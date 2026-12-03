import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, count, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { apiPublicUrl, getEnv, portalUrl } from "../config/env.js";
import { getDb } from "../db/client.js";
import {
  emailMessages,
  mailboxes,
  memberships,
  users,
  workspaces,
  type MailboxProvider,
  type MailboxStatus,
  type MembershipRole,
} from "../db/schema/index.js";
import { hasCapability } from "../auth/permissions.js";
import { googleAuthUrl, googleExchangeCode, googleRefresh, googleRevoke, gmailSend, isGoogleConfigured } from "../providers/email/google.js";
import { graphSend, isMicrosoftConfigured, microsoftAuthUrl, microsoftExchangeCode, microsoftRefresh } from "../providers/email/microsoft.js";
import { buildRawMessage, smtpSend, verifySmtpCredential } from "../providers/email/smtp.js";
import {
  MailError,
  type OAuthCredential,
  type OutgoingEmail,
  type ReplyTarget,
  type SentEmail,
  type SmtpCredential,
} from "../providers/email/types.js";
import { notFound, validationError } from "../utils/errors.js";
import { newId } from "../utils/ids.js";
import { redactString } from "../utils/redact.js";
import { startOfLocalDay } from "../utils/localTime.js";
import { decryptSecret, encryptSecret } from "../utils/secrets.js";
import { writeAudit } from "./audit.js";

export type MailboxRow = typeof mailboxes.$inferSelect;
type OAuthProvider = Exclude<MailboxProvider, "smtp">;

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
const HOST_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

export function isValidEmail(email: string) {
  return email.length <= 254 && EMAIL_RE.test(email);
}

/** Which "Connect" options this server can offer. Google/Microsoft need their OAuth app keys in backend/.env. */
export function providerAvailability() {
  return { google: isGoogleConfigured(), microsoft: isMicrosoftConfigured(), smtp: true };
}

/* ───────────────────────── Views ───────────────────────── */

function parseDays(s: string) {
  return s
    .split(",")
    .map((d) => Number(d))
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
}

function toView(row: MailboxRow, connectedByName: string | null, sentTodayCount: number) {
  return {
    id: row.id,
    provider: row.provider,
    email: row.email,
    displayName: row.displayName,
    status: row.status,
    lastError: row.lastError,
    lastCheckedAt: row.lastCheckedAt,
    lastSyncedAt: row.lastSyncedAt,
    sentToday: sentTodayCount,
    dailyLimit: row.dailyLimit,
    timezone: row.timezone,
    sendStartHour: row.sendStartHour,
    sendEndHour: row.sendEndHour,
    sendDays: parseDays(row.sendDays),
    signature: row.signature,
    connectedAt: row.createdAt,
    connectedByName,
  };
}
export type MailboxView = ReturnType<typeof toView>;

/** Emails sent from Insyder through this mailbox since local midnight (its timezone). */
export async function sentToday(mailbox: Pick<MailboxRow, "id" | "timezone">, now = new Date()) {
  const [row] = await getDb()
    .select({ n: count() })
    .from(emailMessages)
    .where(
      and(
        eq(emailMessages.mailboxId, mailbox.id),
        eq(emailMessages.direction, "out"),
        isNotNull(emailMessages.sentByUserId),
        gte(emailMessages.occurredAt, startOfLocalDay(mailbox.timezone, now)),
      ),
    );
  return Number(row?.n ?? 0);
}

async function withNames(rows: MailboxRow[]) {
  const ids = [...new Set(rows.map((r) => r.connectedBy))];
  const [names, counts] = await Promise.all([
    ids.length ? getDb().select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : [],
    Promise.all(rows.map((r) => sentToday(r))),
  ]);
  const byId = new Map(names.map((n) => [n.id, n.name]));
  return rows.map((r, i) => toView(r, byId.get(r.connectedBy) ?? null, counts[i]!));
}

export async function listMailboxes(tenantId: string, workspaceId: string) {
  const rows = await getDb()
    .select()
    .from(mailboxes)
    .where(and(eq(mailboxes.tenantId, tenantId), eq(mailboxes.workspaceId, workspaceId)))
    .orderBy(asc(mailboxes.createdAt));
  return withNames(rows);
}

async function getRow(tenantId: string, workspaceId: string, mailboxId: string) {
  const [row] = await getDb()
    .select()
    .from(mailboxes)
    .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.tenantId, tenantId), eq(mailboxes.workspaceId, workspaceId)))
    .limit(1);
  if (!row) throw notFound("Mailbox not found");
  return row;
}

async function viewOf(row: MailboxRow) {
  return (await withNames([row]))[0]!;
}

/* ───────────────────────── Saving a connection ───────────────────────── */

/** Insert, or replace the credential of the same address in this workspace (that's how "Reconnect" works). */
async function upsertMailbox(input: {
  tenantId: string;
  workspaceId: string;
  actorUserId: string;
  provider: MailboxProvider;
  email: string;
  displayName: string | null;
  credential: OAuthCredential | SmtpCredential;
}) {
  const db = getDb();
  const now = new Date();
  const credentialFields = {
    provider: input.provider,
    encryptedCredential: encryptSecret(JSON.stringify(input.credential)),
    status: "active" as MailboxStatus,
    lastError: null,
    lastCheckedAt: now,
    connectedBy: input.actorUserId,
    updatedAt: now,
  };
  const [row] = await db
    .insert(mailboxes)
    .values({
      id: newId("mbx"),
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      email: input.email,
      displayName: input.displayName,
      ...credentialFields,
      createdAt: now,
    })
    // A reconnect keeps the mailbox's settings (limit, window, signature, name)
    .onConflictDoUpdate({ target: [mailboxes.workspaceId, mailboxes.email], set: credentialFields })
    .returning();

  await writeAudit({
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "mailbox.connected",
    entityType: "mailbox",
    entityId: row!.id,
    metadata: { provider: input.provider, email: input.email },
  });
  return row!;
}

/* ───────────────────────── OAuth (Google, Microsoft) ───────────────────────── */

type OAuthState = { t: string; w: string; u: string; p: OAuthProvider; r: string; e: number; n: string };

function sign(payload: string) {
  return createHmac("sha256", getEnv().AUTH_SECRET).update(`mailbox-oauth:${payload}`).digest("base64url");
}

function encodeState(s: OAuthState) {
  const payload = Buffer.from(JSON.stringify(s)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function decodeState(state: string | undefined): OAuthState | null {
  if (!state) return null;
  const [payload, sig] = state.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(payload));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  try {
    const s = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as OAuthState;
    return s.e > Date.now() ? s : null;
  } catch {
    return null;
  }
}

function redirectUri(provider: OAuthProvider) {
  return `${apiPublicUrl()}/v1/mailboxes/oauth/${provider}/callback`;
}

/** Only paths inside the portal, so the callback can't be used to bounce people to another site. */
function safeReturnPath(returnTo: string | undefined) {
  const p = (returnTo ?? "").trim();
  return p.startsWith("/") && !p.startsWith("//") && !p.includes("\\") && p.length <= 300 ? p : "/";
}

function portalLink(path: string, params: Record<string, string>) {
  const url = new URL(`${portalUrl()}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

/** Where the browser goes to sign in with Google or Microsoft. The state is signed and expires in 10 minutes. */
export function startOAuth(input: {
  tenantId: string;
  workspaceId: string;
  userId: string;
  provider: string;
  returnTo?: string;
  loginHint?: string;
}) {
  const provider = input.provider as OAuthProvider;
  if (provider !== "google" && provider !== "microsoft") throw validationError("Unknown mail provider");
  if (!providerAvailability()[provider]) {
    throw validationError(
      `Connecting ${provider === "google" ? "Google" : "Microsoft"} isn't set up on this server yet (missing ${provider.toUpperCase()}_CLIENT_ID / _SECRET).`,
    );
  }
  const state = encodeState({
    t: input.tenantId,
    w: input.workspaceId,
    u: input.userId,
    p: provider,
    r: safeReturnPath(input.returnTo),
    e: Date.now() + 10 * 60_000,
    n: randomBytes(8).toString("base64url"),
  });
  const hint = input.loginHint && isValidEmail(input.loginHint) ? input.loginHint : undefined;
  return provider === "google"
    ? googleAuthUrl(state, redirectUri("google"), hint)
    : microsoftAuthUrl(state, redirectUri("microsoft"), hint);
}

/** Whether the person who started the sign-in may still manage mailboxes in that workspace. */
async function stillMayManage(s: OAuthState) {
  const [m] = await getDb()
    .select({ role: memberships.role })
    .from(memberships)
    .innerJoin(workspaces, eq(memberships.workspaceId, workspaces.id))
    .where(
      and(
        eq(memberships.userId, s.u),
        eq(memberships.workspaceId, s.w),
        eq(memberships.tenantId, s.t),
        isNull(memberships.revokedAt),
        isNull(workspaces.deletedAt),
      ),
    )
    .limit(1);
  return Boolean(m && hasCapability(m.role as MembershipRole, "manage_mailboxes"));
}

/**
 * Google or Microsoft sends the browser back here after sign-in. Returns the portal URL to redirect to,
 * with `mailbox_connected` or `mailbox_error` for the Email settings page to show.
 */
export async function completeOAuth(
  providerParam: string,
  query: { code?: string; state?: string; error?: string; error_description?: string },
) {
  const s = decodeState(query.state);
  if (!s || s.p !== providerParam) {
    return portalLink("/", { mailbox_error: "The sign-in link expired. Start again from Settings → Email." });
  }
  const back = (params: Record<string, string>) => portalLink(s.r, params);

  if (query.error) {
    const cancelled = query.error === "access_denied";
    return back({ mailbox_error: cancelled ? "Sign-in was cancelled." : redactString(query.error_description || query.error).slice(0, 300) });
  }
  if (!query.code) return back({ mailbox_error: "No sign-in code came back. Try again." });
  if (!(await stillMayManage(s))) return back({ mailbox_error: "You no longer have permission to connect mailboxes here." });

  try {
    const result =
      s.p === "google"
        ? await googleExchangeCode(query.code, redirectUri("google"))
        : await microsoftExchangeCode(query.code, redirectUri("microsoft"));
    await upsertMailbox({
      tenantId: s.t,
      workspaceId: s.w,
      actorUserId: s.u,
      provider: s.p,
      email: result.email,
      displayName: result.name,
      credential: result.credential,
    });
    return back({ mailbox_connected: result.email });
  } catch (err) {
    const msg = err instanceof MailError ? err.message : "Couldn't finish connecting the mailbox. Try again.";
    if (!(err instanceof MailError)) console.error("[mailboxes] OAuth callback failed:", err);
    return back({ mailbox_error: redactString(msg).slice(0, 300) });
  }
}

/* ───────────────────────── SMTP ───────────────────────── */

export async function connectSmtp(input: {
  tenantId: string;
  workspaceId: string;
  actorUserId: string;
  email: string;
  displayName?: string | null;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
  username?: string | null;
  password: string;
}) {
  const email = input.email.trim().toLowerCase();
  if (!isValidEmail(email)) throw validationError("Enter a valid email address");
  const smtpHost = input.smtpHost.trim().toLowerCase();
  const imapHost = input.imapHost.trim().toLowerCase();
  if (!HOST_RE.test(smtpHost)) throw validationError("Enter the SMTP server name, e.g. smtp.zoho.com");
  if (!HOST_RE.test(imapHost)) throw validationError("Enter the IMAP server name, e.g. imap.zoho.com");
  if (!input.password) throw validationError("Enter the password");

  const credential: SmtpCredential = {
    smtpHost,
    smtpPort: input.smtpPort,
    imapHost,
    imapPort: input.imapPort,
    username: input.username?.trim() || email,
    password: input.password,
  };
  try {
    await verifySmtpCredential(credential);
  } catch (err) {
    throw validationError(err instanceof MailError ? err.message : "Couldn't connect to the mail server");
  }
  const row = await upsertMailbox({
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    provider: "smtp",
    email,
    displayName: input.displayName?.trim() || null,
    credential,
  });
  return viewOf(row);
}

/* ───────────────────────── Settings ───────────────────────── */

export async function updateMailbox(input: {
  tenantId: string;
  workspaceId: string;
  actorUserId: string;
  mailboxId: string;
  displayName?: string | null;
  dailyLimit?: number;
  timezone?: string;
  sendStartHour?: number;
  sendEndHour?: number;
  sendDays?: number[];
  signature?: string | null;
  paused?: boolean;
}) {
  const row = await getRow(input.tenantId, input.workspaceId, input.mailboxId);
  const set: Partial<typeof mailboxes.$inferInsert> = { updatedAt: new Date() };

  if (input.displayName !== undefined) set.displayName = input.displayName?.trim() || null;
  if (input.dailyLimit !== undefined) set.dailyLimit = input.dailyLimit;
  if (input.timezone !== undefined) {
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: input.timezone });
    } catch {
      throw validationError("Unknown timezone");
    }
    set.timezone = input.timezone;
  }
  const start = input.sendStartHour ?? row.sendStartHour;
  const end = input.sendEndHour ?? row.sendEndHour;
  if (end <= start) throw validationError("The sending window must end after it starts");
  set.sendStartHour = start;
  set.sendEndHour = end;
  if (input.sendDays !== undefined) {
    const days = [...new Set(input.sendDays)].sort((a, b) => a - b);
    if (days.length === 0) throw validationError("Pick at least one sending day");
    set.sendDays = days.join(",");
  }
  if (input.signature !== undefined) set.signature = input.signature?.trim() || null;
  if (input.paused !== undefined) {
    if (input.paused) set.status = "paused";
    else if (row.status === "paused") set.status = "active";
    // A mailbox that needs reconnecting stays that way until it's connected again
  }

  const [updated] = await getDb().update(mailboxes).set(set).where(eq(mailboxes.id, row.id)).returning();
  await writeAudit({
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "mailbox.updated",
    entityType: "mailbox",
    entityId: row.id,
    metadata: { email: row.email, fields: Object.keys(set).filter((k) => k !== "updatedAt") },
  });
  return viewOf(updated!);
}

export async function disconnectMailbox(input: { tenantId: string; workspaceId: string; actorUserId: string; mailboxId: string }) {
  const row = await getRow(input.tenantId, input.workspaceId, input.mailboxId);
  if (row.provider === "google") {
    try {
      await googleRevoke((JSON.parse(decryptSecret(row.encryptedCredential)) as OAuthCredential).refreshToken);
    } catch {
      // Revoking is best effort; the token is deleted either way
    }
  }
  await getDb().delete(mailboxes).where(eq(mailboxes.id, row.id));
  await writeAudit({
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "mailbox.disconnected",
    entityType: "mailbox",
    entityId: row.id,
    metadata: { provider: row.provider, email: row.email },
  });
}

/* ───────────────────────── Sending ───────────────────────── */

/** A valid access token, refreshed (and saved) when it's about to expire. */
export async function mailboxAccessToken(row: MailboxRow): Promise<string> {
  return accessToken(row);
}

export function smtpCredentialOf(row: MailboxRow): SmtpCredential {
  return JSON.parse(decryptSecret(row.encryptedCredential)) as SmtpCredential;
}

/** Record a failure on the mailbox; a refused sign-in marks it "needs reconnect". */
export async function recordMailboxError(row: MailboxRow, err: MailError) {
  await getDb()
    .update(mailboxes)
    .set({
      lastCheckedAt: new Date(),
      lastError: err.message,
      ...(err.reconnect ? { status: "needs_reconnect" as MailboxStatus } : {}),
      updatedAt: new Date(),
    })
    .where(eq(mailboxes.id, row.id));
}

async function accessToken(row: MailboxRow): Promise<string> {
  const cred = JSON.parse(decryptSecret(row.encryptedCredential)) as OAuthCredential;
  if (cred.expiresAt > Date.now() + 60_000) return cred.accessToken;
  const fresh = row.provider === "google" ? await googleRefresh(cred.refreshToken) : await microsoftRefresh(cred.refreshToken);
  await getDb()
    .update(mailboxes)
    .set({ encryptedCredential: encryptSecret(JSON.stringify(fresh)), updatedAt: new Date() })
    .where(eq(mailboxes.id, row.id));
  return fresh.accessToken;
}

/** Adds the mailbox's signature under the text. */
function withSignature(text: string, signature: string | null) {
  return signature ? `${text.trimEnd()}\n\n${signature}` : text;
}

/**
 * Send one email from a mailbox. Records the outcome on the mailbox: a refused sign-in marks it
 * "needs reconnect" (and nothing more is sent from it until an admin reconnects). Throws MailError.
 */
export async function sendFromMailbox(
  row: MailboxRow,
  email: { to: string; subject: string; text: string; html?: string; reply?: ReplyTarget },
): Promise<{ sent: SentEmail; text: string }> {
  if (row.status !== "active") {
    throw new MailError(row.status === "paused" ? "This mailbox is paused" : "This mailbox needs to be connected again");
  }
  const msg: OutgoingEmail = {
    fromEmail: row.email,
    fromName: row.displayName,
    to: email.to,
    subject: email.subject,
    text: withSignature(email.text, row.signature),
    ...(email.html ? { html: email.html } : {}),
    ...(email.reply ? { reply: email.reply } : {}),
  };
  try {
    let sent: SentEmail;
    if (row.provider === "google") {
      sent = await gmailSend(await accessToken(row), await buildRawMessage(msg), email.reply?.threadId);
    } else if (row.provider === "microsoft") {
      sent = await graphSend(await accessToken(row), msg);
    } else {
      sent = await smtpSend(smtpCredentialOf(row), msg);
    }
    await getDb().update(mailboxes).set({ lastCheckedAt: new Date(), lastError: null }).where(eq(mailboxes.id, row.id));
    return { sent, text: msg.text };
  } catch (err) {
    const mailErr = err instanceof MailError ? err : new MailError(redactString(err instanceof Error ? err.message : "Sending failed"));
    await recordMailboxError(row, mailErr);
    throw mailErr;
  }
}

/** "Send test email": proves the mailbox can send. Goes to the given address, or the mailbox itself. */
export async function sendTestEmail(input: { tenantId: string; workspaceId: string; mailboxId: string; to?: string | null }) {
  const row = await getRow(input.tenantId, input.workspaceId, input.mailboxId);
  const to = (input.to?.trim() || row.email).toLowerCase();
  if (!isValidEmail(to)) throw validationError("Enter a valid email address to send the test to");
  let error: string | null = null;
  try {
    await sendFromMailbox(row, {
      to,
      subject: "Insyder test email",
      text: [
        "This is a test email from Insyder.",
        "",
        `If you can read it, ${row.email} is connected and outreach from your workspace can be sent from it.`,
      ].join("\n"),
    });
  } catch (err) {
    error = err instanceof MailError ? err.message : "Sending failed";
  }
  const [fresh] = await getDb().select().from(mailboxes).where(eq(mailboxes.id, row.id)).limit(1);
  return { mailbox: await viewOf(fresh!), sentTo: error ? null : to, error };
}
