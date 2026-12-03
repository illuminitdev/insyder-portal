import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { contacts, drafts, emailMessages, mailboxes, users } from "../db/schema/index.js";
import { assertAccountReadable, type MembershipContext } from "../middleware/requireMembership.js";
import { gmailHistoryId } from "../providers/email/google.js";
import { snippetOf } from "../providers/email/parse.js";
import { MailError, type ReplyTarget } from "../providers/email/types.js";
import { AppError, notFound, validationError } from "../utils/errors.js";
import { newId } from "../utils/ids.js";
import { writeAudit } from "./audit.js";
import { extractFirstName } from "./drafts.js";
import { isValidEmail, mailboxAccessToken, sendFromMailbox, sentToday, type MailboxRow } from "./mailboxes.js";
import { isAccountSuppressed, isSuppressed } from "./suppressions.js";

type EmailRow = typeof emailMessages.$inferSelect;

/** Fill {{first_name}}; any other {{placeholder}} left in the text blocks the send. */
export function fillPlaceholders(text: string, contactName: string | null) {
  const first = extractFirstName(contactName);
  const filled = text.replace(/\{\{\s*first_name\s*\}\}/gi, first === "{{first_name}}" ? "there" : first);
  const left = /\{\{[^}]+\}\}/.exec(filled);
  if (left) throw validationError(`Replace ${left[0]} in the email before sending`);
  return filled;
}

const stripRe = (s: string) => s.replace(/^\s*((re|aw|sv|fw|fwd)\s*:\s*)+/i, "").trim();

/**
 * Before the first send, note where the mailbox's history stands, so reply sync later reads only
 * what arrives after it (Gmail history id; Outlook a time just before now). IMAP needs nothing.
 */
async function initSyncCursor(row: MailboxRow) {
  if (row.syncCursor || row.provider === "smtp") return;
  let cursor: string;
  if (row.provider === "google") cursor = await gmailHistoryId(await mailboxAccessToken(row));
  else cursor = new Date(Date.now() - 2 * 60_000).toISOString();
  await getDb().update(mailboxes).set({ syncCursor: cursor }).where(eq(mailboxes.id, row.id));
}

/**
 * Send one email to a contact of the account (or a reply in an existing thread) from a connected
 * mailbox, and file it on the account. Checks: suppression list, mailbox status, daily limit,
 * an approved draft when one is used, and no placeholders left.
 */
export async function sendEmail(input: {
  m: MembershipContext;
  accountId: string;
  mailboxId?: string | null;
  contactId?: string | null;
  subject?: string | null;
  body?: string | null;
  draftId?: string | null;
  replyToId?: string | null;
}) {
  const { m } = input;
  await assertAccountReadable(m, input.accountId);
  const db = getDb();

  // Replying: the thread decides the mailbox, the recipient and the subject
  let parent: EmailRow | null = null;
  if (input.replyToId) {
    [parent] = await db
      .select()
      .from(emailMessages)
      .where(and(eq(emailMessages.id, input.replyToId), eq(emailMessages.accountId, input.accountId), eq(emailMessages.workspaceId, m.workspaceId)))
      .limit(1);
    if (!parent) throw notFound("Email not found");
    if (!parent.mailboxId) throw validationError("The mailbox this conversation was sent from has been disconnected");
  }

  const mailboxId = parent?.mailboxId ?? input.mailboxId;
  if (!mailboxId) throw validationError("Choose the mailbox to send from");
  const [mailbox] = await db
    .select()
    .from(mailboxes)
    .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.workspaceId, m.workspaceId), eq(mailboxes.tenantId, m.tenantId)))
    .limit(1);
  if (!mailbox) throw notFound("Mailbox not found");
  if (mailbox.status !== "active") {
    throw validationError(
      mailbox.status === "paused" ? `${mailbox.email} is paused. Resume it in Settings → Email.` : `${mailbox.email} needs to be connected again in Settings → Email.`,
    );
  }

  // The draft, when one is used: only its approved text is sent
  let draft: typeof drafts.$inferSelect | null = null;
  if (input.draftId) {
    [draft] = await db
      .select()
      .from(drafts)
      .where(and(eq(drafts.id, input.draftId), eq(drafts.workspaceId, m.workspaceId), eq(drafts.accountId, input.accountId)))
      .limit(1);
    if (!draft) throw notFound("Draft not found");
    if (!draft.approvedAt) throw validationError("Approve the draft before sending it");
    if (draft.channel !== "email") throw validationError("Only email drafts can be sent");
  }

  // Recipient
  const contactId = parent?.contactId ?? input.contactId ?? draft?.contactId ?? null;
  let contact: typeof contacts.$inferSelect | null = null;
  if (contactId) {
    [contact] = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.id, contactId), eq(contacts.accountId, input.accountId), eq(contacts.workspaceId, m.workspaceId)))
      .limit(1);
    if (!contact && !parent) throw notFound("Contact not found");
  }
  const to = (parent ? (parent.direction === "in" ? parent.fromEmail : parent.toEmail) : (contact?.email ?? "")).trim().toLowerCase();
  if (!to) throw validationError(contact ? `${contact.name} has no email address. Add one in Decision makers first.` : "Choose who to send to");
  if (!isValidEmail(to)) throw validationError(`${to} isn't a valid email address`);

  // Content
  const rawSubject = parent ? input.subject?.trim() || `Re: ${stripRe(parent.subject)}` : (draft?.subject ?? input.subject ?? "").trim();
  const rawBody = (draft?.body ?? input.body ?? "").trim();
  if (!parent && !rawSubject) throw validationError("Add a subject");
  if (!rawBody) throw validationError("Write the email first");
  if (rawSubject.length > 300) throw validationError("The subject is too long");
  if (rawBody.length > 20_000) throw validationError("The email is too long");
  const subject = fillPlaceholders(rawSubject, contact?.name ?? null);
  const body = fillPlaceholders(rawBody, contact?.name ?? null);

  // Never email someone who opted out, bounced or whose company is suppressed
  if ((await isSuppressed(m.workspaceId, to)) || (await isAccountSuppressed(m.workspaceId, input.accountId))) {
    throw validationError(`${to} is on your suppression list, so nothing can be sent to it`);
  }

  const today = await sentToday(mailbox);
  if (today >= mailbox.dailyLimit) {
    throw new AppError(
      429,
      `${mailbox.email} has sent its ${mailbox.dailyLimit} emails for today. Try tomorrow, use another mailbox, or raise its limit in Settings → Email.`,
      "daily_limit_reached",
    );
  }

  // Threading for a reply
  let reply: ReplyTarget | undefined;
  if (parent) {
    let rootMessageId: string | null = null;
    if (parent.parentId) {
      const [root] = await db.select({ id: emailMessages.internetMessageId }).from(emailMessages).where(eq(emailMessages.id, parent.parentId)).limit(1);
      rootMessageId = root?.id ?? null;
    }
    reply = {
      providerMessageId: parent.providerMessageId,
      threadId: parent.threadId,
      internetMessageId: parent.internetMessageId,
      references: rootMessageId && rootMessageId !== parent.internetMessageId ? [rootMessageId] : [],
    };
  }

  try {
    await initSyncCursor(mailbox);
  } catch (err) {
    // Without a starting point, sync falls back to reading the tracked threads; sending still goes ahead
    console.warn("[emails] could not record the mailbox's sync start:", err instanceof Error ? err.message : err);
  }

  let result: Awaited<ReturnType<typeof sendFromMailbox>>;
  try {
    result = await sendFromMailbox(mailbox, { to, subject, text: body, ...(reply ? { reply } : {}) });
  } catch (err) {
    if (err instanceof MailError) throw new AppError(502, err.message, err.reconnect ? "mailbox_needs_reconnect" : "send_failed");
    throw err;
  }

  const now = new Date();
  const [row] = await db
    .insert(emailMessages)
    .values({
      id: newId("eml"),
      tenantId: m.tenantId,
      workspaceId: m.workspaceId,
      accountId: input.accountId,
      contactId: contact?.id ?? null,
      mailboxId: mailbox.id,
      draftId: draft?.id ?? null,
      parentId: parent?.id ?? null,
      direction: "out",
      kind: "email",
      status: "sent",
      fromEmail: mailbox.email,
      fromName: mailbox.displayName,
      toEmail: to,
      subject: subject || `Re: ${stripRe(parent?.subject ?? "")}`,
      bodyText: result.text,
      snippet: snippetOf(body),
      providerMessageId: result.sent.providerMessageId,
      threadId: result.sent.threadId ?? parent?.threadId ?? null,
      internetMessageId: result.sent.internetMessageId,
      sentByUserId: m.userId,
      occurredAt: now,
    })
    .returning();

  await writeAudit({
    tenantId: m.tenantId,
    workspaceId: m.workspaceId,
    actorUserId: m.userId,
    action: parent ? "email.replied" : "email.sent",
    entityType: "account",
    entityId: input.accountId,
    metadata: { emailId: row!.id, mailbox: mailbox.email, toDomain: to.split("@")[1], draftId: draft?.id ?? null },
  });
  return { message: (await toViews([row!]))[0]!, mailboxId: mailbox.id };
}

/* ───────────────────────── Reading ───────────────────────── */

async function toViews(rows: EmailRow[]) {
  const db = getDb();
  const userIds = [...new Set(rows.map((r) => r.sentByUserId).filter((x): x is string => Boolean(x)))];
  const contactIds = [...new Set(rows.map((r) => r.contactId).filter((x): x is string => Boolean(x)))];
  const [names, people] = await Promise.all([
    userIds.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds)) : [],
    contactIds.length ? db.select({ id: contacts.id, name: contacts.name }).from(contacts).where(inArray(contacts.id, contactIds)) : [],
  ]);
  const userName = new Map(names.map((n) => [n.id, n.name]));
  const contactName = new Map(people.map((p) => [p.id, p.name]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  // One key per conversation: the provider's thread id, else the first email of the chain
  const threadKey = (r: EmailRow): string => {
    if (r.threadId) return r.threadId;
    let cur = r;
    for (let i = 0; i < 20 && cur.parentId && byId.has(cur.parentId); i++) cur = byId.get(cur.parentId)!;
    return cur.threadId ?? cur.id;
  };
  return rows.map((r) => ({
    id: r.id,
    direction: r.direction,
    kind: r.kind,
    status: r.status,
    fromEmail: r.fromEmail,
    fromName: r.fromName,
    toEmail: r.toEmail,
    subject: r.subject,
    snippet: r.snippet,
    bodyText: r.bodyText,
    threadKey: threadKey(r),
    parentId: r.parentId,
    contactId: r.contactId,
    contactName: r.contactId ? (contactName.get(r.contactId) ?? null) : null,
    mailboxId: r.mailboxId,
    sentByName: r.sentByUserId ? (userName.get(r.sentByUserId) ?? null) : null,
    sentFromInbox: r.direction === "out" && !r.sentByUserId,
    occurredAt: r.occurredAt,
  }));
}
export type EmailView = Awaited<ReturnType<typeof toViews>>[number];

/** Every email on the account, oldest first, grouped by the browser via threadKey. */
export async function listAccountEmails(m: MembershipContext, accountId: string) {
  await assertAccountReadable(m, accountId);
  const rows = await getDb()
    .select()
    .from(emailMessages)
    .where(and(eq(emailMessages.accountId, accountId), eq(emailMessages.workspaceId, m.workspaceId), eq(emailMessages.tenantId, m.tenantId)))
    .orderBy(asc(emailMessages.occurredAt));
  return toViews(rows);
}
