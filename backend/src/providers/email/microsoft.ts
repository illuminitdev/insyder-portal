import { getEnv } from "../../config/env.js";
import { MailError, providerErrorText, type OAuthCredential, type OutgoingEmail, type SentEmail } from "./types.js";

/**
 * Outlook / Microsoft 365 through Microsoft Graph. The "common" endpoint lets any work, school or
 * personal Microsoft account sign in. Mail.ReadWrite is needed to create the message before sending it
 * (so its ids are known for reply tracking) and to read replies in phase 2.
 */
const AUTHORITY = "https://login.microsoftonline.com/common/oauth2/v2.0";
const SCOPES = [
  "openid",
  "email",
  "profile",
  "offline_access",
  "https://graph.microsoft.com/User.Read",
  "https://graph.microsoft.com/Mail.Send",
  "https://graph.microsoft.com/Mail.ReadWrite",
];
const GRAPH = "https://graph.microsoft.com/v1.0";
const TIMEOUT = 20_000;

export function isMicrosoftConfigured() {
  const env = getEnv();
  return Boolean(env.MICROSOFT_CLIENT_ID.trim() && env.MICROSOFT_CLIENT_SECRET.trim());
}

export function microsoftAuthUrl(state: string, redirectUri: string, loginHint?: string) {
  const p = new URLSearchParams({
    client_id: getEnv().MICROSOFT_CLIENT_ID.trim(),
    redirect_uri: redirectUri,
    response_type: "code",
    response_mode: "query",
    scope: SCOPES.join(" "),
    prompt: "select_account",
    state,
  });
  if (loginHint) p.set("login_hint", loginHint);
  return `${AUTHORITY}/authorize?${p}`;
}

type TokenResponse = { access_token: string; expires_in: number; refresh_token?: string };

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const env = getEnv();
  const res = await fetch(`${AUTHORITY}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.MICROSOFT_CLIENT_ID.trim(),
      client_secret: env.MICROSOFT_CLIENT_SECRET.trim(),
      scope: SCOPES.join(" "),
      ...params,
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) {
    const reason = await providerErrorText(res);
    throw new MailError(`Microsoft refused the sign-in (${reason})`, reason.startsWith("invalid_grant"));
  }
  return (await res.json()) as TokenResponse;
}

export async function microsoftExchangeCode(code: string, redirectUri: string) {
  const t = await tokenRequest({ code, redirect_uri: redirectUri, grant_type: "authorization_code" });
  if (!t.refresh_token) throw new MailError("Microsoft didn't return a refresh token. Connect again.");

  const res = await fetch(`${GRAPH}/me?$select=displayName,mail,userPrincipalName`, {
    headers: { Authorization: `Bearer ${t.access_token}` },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw new MailError(`Could not read the Microsoft account (${await providerErrorText(res)})`);
  const me = (await res.json()) as { displayName?: string; mail?: string | null; userPrincipalName?: string };
  const email = (me.mail || me.userPrincipalName || "").toLowerCase();
  if (!email.includes("@")) throw new MailError("Microsoft didn't share the account's email address");

  const credential: OAuthCredential = {
    refreshToken: t.refresh_token,
    accessToken: t.access_token,
    expiresAt: Date.now() + t.expires_in * 1000,
  };
  return { credential, email, name: me.displayName ?? null };
}

export async function microsoftRefresh(refreshToken: string): Promise<OAuthCredential> {
  const t = await tokenRequest({ refresh_token: refreshToken, grant_type: "refresh_token" });
  return {
    // Microsoft rotates refresh tokens: keep the new one
    refreshToken: t.refresh_token ?? refreshToken,
    accessToken: t.access_token,
    expiresAt: Date.now() + t.expires_in * 1000,
  };
}

async function graph(accessToken: string, path: string, body: unknown) {
  const res = await fetch(`${GRAPH}${path}`, {
    method: "POST",
    // Immutable ids: a message keeps its id when it moves from Drafts to Sent Items
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) {
    throw new MailError(`Outlook didn't send the email (${await providerErrorText(res)})`, res.status === 401);
  }
  return res.status === 202 || res.status === 204 ? null : ((await res.json()) as Record<string, string>);
}

/**
 * Create the message first (to learn its ids), then send it. It lands in the user's Sent Items.
 * A reply is created with createReply on the message it answers, so Outlook keeps it in that conversation.
 */
export async function graphSend(accessToken: string, msg: OutgoingEmail): Promise<SentEmail> {
  const created = msg.reply
    ? await graph(accessToken, `/me/messages/${encodeURIComponent(msg.reply.providerMessageId)}/createReply`, {
        message: { toRecipients: [{ emailAddress: { address: msg.to } }] },
        comment: msg.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>"),
      })
    : await graph(accessToken, "/me/messages", {
        subject: msg.subject,
        body: msg.html ? { contentType: "HTML", content: msg.html } : { contentType: "Text", content: msg.text },
        toRecipients: [{ emailAddress: { address: msg.to } }],
      });
  if (!created?.id) throw new MailError("Outlook didn't create the email");
  await graph(accessToken, `/me/messages/${encodeURIComponent(created.id)}/send`, {});
  return {
    providerMessageId: created.id,
    threadId: created.conversationId ?? null,
    internetMessageId: created.internetMessageId ?? null,
  };
}

export type GraphMessage = {
  id: string;
  conversationId: string | null;
  internetMessageId: string | null;
  subject: string;
  fromEmail: string;
  fromName: string | null;
  toEmail: string;
  receivedAt: string;
  headers: Record<string, string>;
};

type GraphRaw = {
  id: string;
  conversationId?: string;
  internetMessageId?: string;
  subject?: string;
  from?: { emailAddress?: { address?: string; name?: string } };
  toRecipients?: Array<{ emailAddress?: { address?: string } }>;
  receivedDateTime: string;
  internetMessageHeaders?: Array<{ name: string; value: string }>;
};

/**
 * Messages received or sent after `sinceIso` (every folder, drafts excluded), oldest first. Headers
 * only: bodies are fetched one by one, and only for messages in Insyder's threads.
 */
export async function graphMessagesSince(accessToken: string, sinceIso: string, maxPages = 5) {
  const select = "id,conversationId,internetMessageId,subject,from,toRecipients,receivedDateTime,internetMessageHeaders";
  let url: string | null =
    `${GRAPH}/me/messages?$filter=${encodeURIComponent(`receivedDateTime gt ${sinceIso} and isDraft eq false`)}` +
    `&$orderby=receivedDateTime asc&$top=50&$select=${select}`;
  const out: GraphMessage[] = [];
  for (let page = 0; url && page < maxPages; page++) {
    const res: Response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Prefer: 'outlook.body-content-type="text", IdType="ImmutableId"',
      },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!res.ok) throw new MailError(`Outlook didn't answer (${await providerErrorText(res)})`, res.status === 401);
    const data = (await res.json()) as { value: GraphRaw[]; "@odata.nextLink"?: string };
    for (const m of data.value) {
      out.push({
        id: m.id,
        conversationId: m.conversationId ?? null,
        internetMessageId: m.internetMessageId ?? null,
        subject: m.subject ?? "",
        fromEmail: (m.from?.emailAddress?.address ?? "").toLowerCase(),
        fromName: m.from?.emailAddress?.name ?? null,
        toEmail: (m.toRecipients?.[0]?.emailAddress?.address ?? "").toLowerCase(),
        receivedAt: m.receivedDateTime,
        headers: Object.fromEntries((m.internetMessageHeaders ?? []).map((h) => [h.name.toLowerCase(), h.value])),
      });
    }
    url = data["@odata.nextLink"] ?? null;
  }
  return out;
}

/** One message's body as plain text. */
export async function graphGetBodyText(accessToken: string, id: string): Promise<string> {
  const res = await fetch(`${GRAPH}/me/messages/${encodeURIComponent(id)}?$select=body`, {
    headers: { Authorization: `Bearer ${accessToken}`, Prefer: 'outlook.body-content-type="text", IdType="ImmutableId"' },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) return "";
  const data = (await res.json()) as { body?: { content?: string } };
  return data.body?.content ?? "";
}

/** The full MIME of one message (used to find which email a bounce is about). */
export async function graphGetMime(accessToken: string, id: string): Promise<string> {
  const res = await fetch(`${GRAPH}/me/messages/${encodeURIComponent(id)}/$value`, {
    headers: { Authorization: `Bearer ${accessToken}`, Prefer: 'IdType="ImmutableId"' },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) return "";
  return (await res.text()).slice(0, 200_000);
}
