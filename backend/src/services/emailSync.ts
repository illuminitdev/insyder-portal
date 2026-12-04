import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { emailMessages, mailboxes, suppressions } from "../db/schema/index.js";
import { gmailGetRaw, gmailHistoryId, gmailHistorySince, gmailThreadMessageIds, type GmailAdded } from "../providers/email/google.js";
import { graphGetBodyText, graphGetMime, graphMessagesSince } from "../providers/email/microsoft.js";
import { classify, messageIdsIn, normalizeMessageId, parseRawEmail, snippetOf } from "../providers/email/parse.js";
import { imapFetchNew } from "../providers/email/smtp.js";
import { MailError, type FetchedMessage } from "../providers/email/types.js";
import { newId } from "../utils/ids.js";
import { redactString } from "../utils/redact.js";
import { writeAudit } from "./audit.js";
import { mailboxAccessToken, recordMailboxError, smtpCredentialOf, type MailboxRow } from "./mailboxes.js";
import { isSuppressed } from "./suppressions.js";

type EmailRow = typeof emailMessages.$inferSelect;

/** Replies are looked for on emails sent in this window. */
export const TRACK_DAYS = 30;
/** Gmail fallback (history too old): read at most this many recent threads. */
const MAX_THREAD_SCAN = 50;

/** The emails this mailbox sent recently, indexed every way a reply can point back to them. */
async function trackedFor(mailbox: MailboxRow) {
  const since = new Date(Date.now() - TRACK_DAYS * 86_400_000);
  const rows = await getDb()
    .select()
    .from(emailMessages)
    .where(and(eq(emailMessages.mailboxId, mailbox.id), gte(emailMessages.occurredAt, since)))
    .orderBy(desc(emailMessages.occurredAt));
  const outbound = rows.filter((r) => r.direction === "out");
  const byThread = new Map<string, EmailRow[]>();
  const byMessageId = new Map<string, EmailRow>();
  const known = new Set<string>();
  for (const r of rows) {
    known.add(r.providerMessageId);
    if (r.internetMessageId) byMessageId.set(r.internetMessageId, r);
    if (r.threadId) byThread.set(r.threadId, [...(byThread.get(r.threadId) ?? []), r]);
  }
  return { rows, outbound, byThread, byMessageId, known };
}
type Tracked = Awaited<ReturnType<typeof trackedFor>>;

/** The outbound email a fetched message belongs to, or null when it's unrelated mail. */
export function findParent(msg: FetchedMessage, t: Pick<Tracked, "byThread" | "byMessageId" | "outbound">): EmailRow | null {
  const resolveOut = (r: EmailRow | undefined) => {
    if (!r) return null;
    if (r.direction === "out") return r;
    return r.parentId ? (t.outbound.find((o) => o.id === r.parentId) ?? null) : null;
  };
  // 1. Same provider thread: the latest email we sent in it to this person, else the latest before it
  if (msg.threadId && t.byThread.has(msg.threadId)) {
    const inThread = t.byThread.get(msg.threadId)!.filter((r) => r.direction === "out");
    const toSender = inThread.find((r) => r.toEmail === msg.fromEmail);
    const before = inThread.find((r) => r.occurredAt.getTime() <= msg.date.getTime());
    const hit = toSender ?? before ?? inThread[0];
    if (hit) return hit;
  }
  // 2. In-Reply-To / References headers
  for (const id of [msg.inReplyTo, ...msg.references.slice().reverse()]) {
    const hit = id ? resolveOut(t.byMessageId.get(id)) : null;
    if (hit) return hit;
  }
  // 3. Bounces quote the failed email: look for its Message-ID, then its recipient
  if (msg.bounce && msg.rawText) {
    for (const id of messageIdsIn(msg.rawText)) {
      const hit = resolveOut(t.byMessageId.get(id));
      if (hit) return hit;
    }
    const lower = msg.rawText.toLowerCase();
    const byRecipient = t.outbound.find((o) => o.sentByUserId && lower.includes(o.toEmail));
    if (byRecipient) return byRecipient;
  }
  return null;
}

/** Store one fetched message on the thread it belongs to and update the email it answers. */
async function record(mailbox: MailboxRow, msg: FetchedMessage, parent: EmailRow) {
  const db = getDb();
  const fromUs = msg.fromEmail === mailbox.email;
  const kind = fromUs ? "email" : msg.bounce ? "bounce" : msg.autoReply ? "auto_reply" : "reply";
  const [row] = await db
    .insert(emailMessages)
    .values({
      id: newId("eml"),
      tenantId: parent.tenantId,
      workspaceId: parent.workspaceId,
      accountId: parent.accountId,
      contactId: parent.contactId,
      mailboxId: mailbox.id,
      draftId: null,
      parentId: parent.id,
      direction: fromUs ? "out" : "in",
      kind,
      status: fromUs ? "sent" : "received",
      fromEmail: msg.fromEmail || "unknown",
      fromName: msg.fromName,
      toEmail: msg.toEmail || (fromUs ? parent.toEmail : mailbox.email),
      subject: msg.subject.slice(0, 500),
      bodyText: msg.text,
      snippet: snippetOf(msg.text),
      providerMessageId: msg.providerMessageId,
      threadId: msg.threadId ?? parent.threadId,
      internetMessageId: msg.internetMessageId,
      sentByUserId: null,
      occurredAt: msg.date,
    })
    .onConflictDoNothing({ target: [emailMessages.mailboxId, emailMessages.providerMessageId] })
    .returning();
  if (!row || fromUs) return row ? kind : null;

  if (kind === "reply" && parent.status !== "bounced") {
    await db.update(emailMessages).set({ status: "replied" }).where(eq(emailMessages.id, parent.id));
  }
  if (kind === "bounce") {
    await db.update(emailMessages).set({ status: "bounced" }).where(eq(emailMessages.id, parent.id));
    // A bounced address goes on the suppression list so nothing is sent to it again
    if (!(await isSuppressed(parent.workspaceId, parent.toEmail))) {
      await db.insert(suppressions).values({
        id: newId("sup"),
        tenantId: parent.tenantId,
        workspaceId: parent.workspaceId,
        addressOrDomain: parent.toEmail,
        reason: "do_not_contact",
        source: "bounce",
        createdBy: null,
      });
      await writeAudit({
        tenantId: parent.tenantId,
        workspaceId: parent.workspaceId,
        action: "suppression.created",
        entityType: "account",
        entityId: parent.accountId,
        metadata: { reason: "do_not_contact", source: "bounce", emailId: parent.id },
      });
    }
  }
  return kind;
}

/* ───────────────────────── Per provider ───────────────────────── */

async function fetchGmail(mailbox: MailboxRow, t: Tracked) {
  const token = await mailboxAccessToken(mailbox);
  let candidates: GmailAdded[];
  let cursor: string;
  const history = mailbox.syncCursor ? await gmailHistorySince(token, mailbox.syncCursor) : null;
  if (history) {
    candidates = history.added;
    cursor = history.historyId;
  } else {
    // No starting point, or Google dropped that history: read the tracked threads directly
    cursor = await gmailHistoryId(token);
    const threads = [...t.byThread.keys()].slice(0, MAX_THREAD_SCAN);
    candidates = (await Promise.all(threads.map((id) => gmailThreadMessageIds(token, id)))).flat();
  }
  const fetched: FetchedMessage[] = [];
  for (const c of candidates) {
    // Only threads Insyder started are opened. Gmail files bounces in the failed email's thread too,
    // so nothing else in the inbox is ever read.
    if (t.known.has(c.id) || c.labelIds.includes("DRAFT") || !t.byThread.has(c.threadId)) continue;
    const raw = await gmailGetRaw(token, c.id);
    if (!raw) continue;
    fetched.push(await parseRawEmail(raw.raw, { providerMessageId: c.id, threadId: raw.threadId, date: raw.date }));
  }
  return { fetched, cursor };
}

async function fetchOutlook(mailbox: MailboxRow, t: Tracked) {
  const token = await mailboxAccessToken(mailbox);
  const oldest = t.outbound.length ? t.outbound[t.outbound.length - 1]!.occurredAt : new Date();
  const since = mailbox.syncCursor ?? new Date(oldest.getTime() - 60_000).toISOString();
  const list = await graphMessagesSince(token, since);
  const fetched: FetchedMessage[] = [];
  let cursor = since;
  for (const g of list) {
    cursor = g.receivedAt > cursor ? g.receivedAt : cursor;
    if (t.known.has(g.id)) continue;
    const header = (name: string) => g.headers[name] ?? null;
    const { bounce, autoReply } = classify({ fromEmail: g.fromEmail, subject: g.subject, header });
    const inThread = Boolean(g.conversationId && t.byThread.has(g.conversationId));
    const inReplyTo = normalizeMessageId(messageIdsIn(header("in-reply-to"))[0] ?? null);
    const references = messageIdsIn(header("references"));
    const referencesUs = [inReplyTo, ...references].some((id) => id && t.byMessageId.has(id));
    if (!inThread && !referencesUs && !bounce) continue;
    // The body is downloaded only for messages that belong to Insyder's threads
    const text = await graphGetBodyText(token, g.id);
    fetched.push({
      providerMessageId: g.id,
      threadId: g.conversationId,
      internetMessageId: normalizeMessageId(g.internetMessageId),
      inReplyTo,
      references,
      fromEmail: g.fromEmail,
      fromName: g.fromName,
      toEmail: g.toEmail,
      subject: g.subject,
      text: text.slice(0, 20_000),
      date: new Date(g.receivedAt),
      autoReply,
      bounce,
      ...(bounce && !inThread ? { rawText: await graphGetMime(token, g.id) } : {}),
    });
  }
  return { fetched, cursor };
}

async function fetchImap(mailbox: MailboxRow, t: Tracked) {
  const oldest = t.outbound.length ? t.outbound[t.outbound.length - 1]!.occurredAt : new Date();
  const since = new Date(oldest.getTime() - 86_400_000);
  const { sources, cursor } = await imapFetchNew(smtpCredentialOf(mailbox), mailbox.syncCursor, since, (h) => {
    const ids = [normalizeMessageId(h.inReplyTo), ...h.references];
    if (ids.some((id) => id && t.byMessageId.has(id))) return true;
    return classify({ fromEmail: h.fromEmail, subject: h.subject, header: () => null }).bounce;
  });
  const fetched: FetchedMessage[] = [];
  for (const s of sources) fetched.push(await parseRawEmail(s.source, { threadId: null, date: s.date }));
  return { fetched, cursor };
}

/* ───────────────────────── Entry point ───────────────────────── */

export type SyncResult = { checked: number; replies: number; autoReplies: number; bounces: number; skipped?: string };

/**
 * Look for replies, out-of-office answers and bounces to the emails this mailbox sent in the last
 * TRACK_DAYS days. Only messages in those threads are stored; the rest of the inbox is ignored.
 */
export async function syncMailbox(mailboxId: string): Promise<SyncResult> {
  const db = getDb();
  const [mailbox] = await db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).limit(1);
  const result: SyncResult = { checked: 0, replies: 0, autoReplies: 0, bounces: 0 };
  if (!mailbox) return { ...result, skipped: "mailbox removed" };
  if (mailbox.status !== "active") return { ...result, skipped: `mailbox ${mailbox.status}` };

  const t = await trackedFor(mailbox);
  if (!t.outbound.some((o) => o.sentByUserId)) {
    await db.update(mailboxes).set({ lastSyncedAt: new Date() }).where(eq(mailboxes.id, mailbox.id));
    return { ...result, skipped: "nothing sent recently" };
  }

  let fetched: FetchedMessage[];
  let cursor: string;
  try {
    ({ fetched, cursor } =
      mailbox.provider === "google" ? await fetchGmail(mailbox, t) : mailbox.provider === "microsoft" ? await fetchOutlook(mailbox, t) : await fetchImap(mailbox, t));
  } catch (err) {
    const mailErr = err instanceof MailError ? err : new MailError(redactString(err instanceof Error ? err.message : "Couldn't check for replies"));
    await recordMailboxError(mailbox, mailErr);
    throw mailErr;
  }

  for (const msg of fetched.sort((a, b) => a.date.getTime() - b.date.getTime())) {
    result.checked++;
    const parent = findParent(msg, t);
    if (!parent) continue;
    const kind = await record(mailbox, msg, parent);
    if (kind === "reply") result.replies++;
    if (kind === "auto_reply") result.autoReplies++;
    if (kind === "bounce") result.bounces++;
    // Later messages in the same run can thread onto this one
    t.known.add(msg.providerMessageId);
  }

  await db
    .update(mailboxes)
    .set({ syncCursor: cursor, lastSyncedAt: new Date(), lastError: null })
    .where(eq(mailboxes.id, mailbox.id));
  return result;
}

/** Mailboxes that sent from Insyder since `since` (they need reply checks). */
export async function mailboxesWithRecentSends(since: Date) {
  const rows = await getDb()
    .selectDistinct({ mailboxId: emailMessages.mailboxId })
    .from(emailMessages)
    .innerJoin(mailboxes, eq(emailMessages.mailboxId, mailboxes.id))
    .where(
      and(
        eq(emailMessages.direction, "out"),
        isNotNull(emailMessages.sentByUserId),
        gte(emailMessages.occurredAt, since),
        inArray(mailboxes.status, ["active"]),
      ),
    );
  return rows.map((r) => r.mailboxId).filter((id): id is string => Boolean(id));
}

/** When the mailbox last sent from Insyder (drives how often replies are checked). */
export async function lastSendAt(mailboxId: string) {
  const [row] = await getDb()
    .select({ at: emailMessages.occurredAt })
    .from(emailMessages)
    .where(and(eq(emailMessages.mailboxId, mailboxId), eq(emailMessages.direction, "out"), isNotNull(emailMessages.sentByUserId)))
    .orderBy(desc(emailMessages.occurredAt))
    .limit(1);
  return row?.at ?? null;
}
