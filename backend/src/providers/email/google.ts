import { getEnv } from "../../config/env.js";
import { MailError, providerErrorText, type OAuthCredential, type SentEmail } from "./types.js";


const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const SCOPES = ["openid", "email", "profile", SEND_SCOPE, READ_SCOPE];

const TIMEOUT = 20_000;

export function isGoogleConfigured() {
  const env = getEnv();
  return Boolean(env.GOOGLE_CLIENT_ID.trim() && env.GOOGLE_CLIENT_SECRET.trim());
}

export function googleAuthUrl(state: string, redirectUri: string, loginHint?: string) {
  const p = new URLSearchParams({
    client_id: getEnv().GOOGLE_CLIENT_ID.trim(),
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    // offline + consent: Google returns a refresh token every time, also on reconnect
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state,
  });
  if (loginHint) p.set("login_hint", loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

type TokenResponse = { access_token: string; expires_in: number; refresh_token?: string; scope?: string };

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const env = getEnv();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID.trim(), client_secret: env.GOOGLE_CLIENT_SECRET.trim(), ...params }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) {
    const reason = await providerErrorText(res);
    // invalid_grant: the refresh token was revoked, expired or the password changed
    throw new MailError(`Google refused the sign-in (${reason})`, reason.startsWith("invalid_grant"));
  }
  return (await res.json()) as TokenResponse;
}

/** Swap the code from Google's redirect for tokens, and read which address signed in. */
export async function googleExchangeCode(code: string, redirectUri: string) {
  const t = await tokenRequest({ code, redirect_uri: redirectUri, grant_type: "authorization_code" });
  const granted = new Set((t.scope ?? "").split(" "));
  if (!granted.has(SEND_SCOPE) || !granted.has(READ_SCOPE)) {
    throw new MailError(
      "Insyder needs both permissions Google asks for (send email, and read email to see replies). Connect again and leave both ticked.",
    );
  }
  if (!t.refresh_token) throw new MailError("Google didn't return a refresh token. Connect again.");

  const res = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${t.access_token}` },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw new MailError(`Could not read the Google account (${await providerErrorText(res)})`);
  const me = (await res.json()) as { email?: string; email_verified?: boolean; name?: string };
  if (!me.email) throw new MailError("Google didn't share the account's email address");

  const credential: OAuthCredential = {
    refreshToken: t.refresh_token,
    accessToken: t.access_token,
    expiresAt: Date.now() + t.expires_in * 1000,
  };
  return { credential, email: me.email.toLowerCase(), name: me.name ?? null };
}

export async function googleRefresh(refreshToken: string): Promise<OAuthCredential> {
  const t = await tokenRequest({ refresh_token: refreshToken, grant_type: "refresh_token" });
  return {
    refreshToken: t.refresh_token ?? refreshToken,
    accessToken: t.access_token,
    expiresAt: Date.now() + t.expires_in * 1000,
  };
}

/** Send a complete RFC 822 message through the Gmail API; with a threadId it joins that thread. */
export async function gmailSend(accessToken: string, raw: Buffer, threadId?: string | null): Promise<SentEmail> {
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: raw.toString("base64url"), ...(threadId ? { threadId } : {}) }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) {
    throw new MailError(`Gmail didn't send the email (${await providerErrorText(res)})`, res.status === 401);
  }
  const sent = (await res.json()) as { id: string; threadId: string };
  const header = /^Message-ID:\s*(<[^>]+>)/im.exec(raw.toString("utf8", 0, Math.min(raw.length, 8000)));
  return { providerMessageId: sent.id, threadId: sent.threadId, internetMessageId: header?.[1] ?? null };
}

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

async function gmailGet<T>(accessToken: string, path: string): Promise<{ status: number; data: T | null }> {
  const res = await fetch(`${GMAIL}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (res.status === 404) return { status: 404, data: null };
  if (!res.ok) throw new MailError(`Gmail didn't answer (${await providerErrorText(res)})`, res.status === 401);
  return { status: res.status, data: (await res.json()) as T };
}

/** The mailbox's current history id: reply sync reads only what is added after it. */
export async function gmailHistoryId(accessToken: string): Promise<string> {
  const { data } = await gmailGet<{ historyId: string }>(accessToken, "/profile");
  if (!data?.historyId) throw new MailError("Gmail didn't return the mailbox's history id");
  return data.historyId;
}

export type GmailAdded = { id: string; threadId: string; labelIds: string[] };

/**
 * Messages added since `startHistoryId` (every folder). Returns null when Google no longer has that
 * history (about a week old), so the caller can fall back to reading the tracked threads.
 */
export async function gmailHistorySince(accessToken: string, startHistoryId: string, maxPages = 10) {
  const added: GmailAdded[] = [];
  let historyId = startHistoryId;
  let pageToken: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const p = new URLSearchParams({ startHistoryId, historyTypes: "messageAdded", maxResults: "500" });
    if (pageToken) p.set("pageToken", pageToken);
    const { data } = await gmailGet<{
      history?: Array<{ messagesAdded?: Array<{ message: { id: string; threadId: string; labelIds?: string[] } }> }>;
      historyId: string;
      nextPageToken?: string;
    }>(accessToken, `/history?${p}`);
    if (!data) return null;
    for (const h of data.history ?? []) {
      for (const a of h.messagesAdded ?? []) added.push({ id: a.message.id, threadId: a.message.threadId, labelIds: a.message.labelIds ?? [] });
    }
    historyId = data.historyId;
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }
  return { added, historyId };
}

/** Message ids in one thread (fallback when the history is too old). */
export async function gmailThreadMessageIds(accessToken: string, threadId: string): Promise<GmailAdded[]> {
  const { data } = await gmailGet<{ messages?: Array<{ id: string; threadId: string; labelIds?: string[] }> }>(
    accessToken,
    `/threads/${encodeURIComponent(threadId)}?format=minimal`,
  );
  return (data?.messages ?? []).map((m) => ({ id: m.id, threadId: m.threadId, labelIds: m.labelIds ?? [] }));
}

/** One message as raw RFC 822, with the time Gmail received it. */
export async function gmailGetRaw(accessToken: string, id: string) {
  const { data } = await gmailGet<{ raw: string; threadId: string; internalDate: string; labelIds?: string[] }>(
    accessToken,
    `/messages/${encodeURIComponent(id)}?format=raw`,
  );
  if (!data) return null;
  return {
    raw: Buffer.from(data.raw, "base64url"),
    threadId: data.threadId,
    date: new Date(Number(data.internalDate)),
    labelIds: data.labelIds ?? [],
  };
}

/** Best effort: tell Google the app no longer needs access (on disconnect). */
export async function googleRevoke(token: string) {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch(() => undefined);
}
