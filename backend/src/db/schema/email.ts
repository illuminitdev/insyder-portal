import { pgTable, text, timestamp, integer, index, uniqueIndex } from "drizzle-orm/pg-core";
import { tenants, workspaces } from "./identity.js";
import { accounts } from "./accounts.js";
import { contacts } from "./contacts.js";
import { drafts } from "./drafts.js";

/** How a mailbox is reached: Google (Gmail API), Microsoft (Graph) or plain SMTP + IMAP. */
export const mailboxProviders = ["google", "microsoft", "smtp"] as const;
export type MailboxProvider = (typeof mailboxProviders)[number];

/** active: sends · needs_reconnect: the sign-in was revoked or expired · paused: switched off by an admin */
export const mailboxStatuses = ["active", "needs_reconnect", "paused"] as const;
export type MailboxStatus = (typeof mailboxStatuses)[number];

/**
 * A mailbox a workspace sends outreach from. Emails go out through the customer's own mailbox, so they
 * pass SPF/DKIM and land in its Sent folder. The credential (OAuth tokens, or SMTP/IMAP login) is encrypted
 * at rest and never returned to the browser.
 */
export const mailboxes = pgTable(
  "mailboxes",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    provider: text("provider").notNull().$type<MailboxProvider>(),
    /** Lower-cased sending address */
    email: text("email").notNull(),
    /** Name shown in the From line, e.g. "Sam Patel" */
    displayName: text("display_name"),
    encryptedCredential: text("encrypted_credential").notNull(),
    status: text("status").notNull().$type<MailboxStatus>().default("active"),
    lastError: text("last_error"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    /** Most outreach emails sent from this mailbox per day */
    dailyLimit: integer("daily_limit").notNull().default(40),
    /** IANA timezone of the sending window, e.g. "Europe/London" */
    timezone: text("timezone").notNull().default("UTC"),
    /** Sending window: from this hour (inclusive) to the end hour (exclusive), local time */
    sendStartHour: integer("send_start_hour").notNull().default(9),
    sendEndHour: integer("send_end_hour").notNull().default(17),
    /** Days emails may go out, comma-separated, 0 = Sunday … 6 = Saturday */
    sendDays: text("send_days").notNull().default("1,2,3,4,5"),
    /** Plain-text signature added under each email */
    signature: text("signature"),
    /** Where reply sync last stopped: Gmail historyId, Graph ISO time, or IMAP "uidValidity:uid" */
    syncCursor: text("sync_cursor"),
    /** When replies were last checked */
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    connectedBy: text("connected_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("mailboxes_workspace_email_uidx").on(t.workspaceId, t.email),
    index("mailboxes_tenant_idx").on(t.tenantId),
  ],
);

/** out: sent to a lead (from Insyder, or by the user from their own inbox in a tracked thread) · in: came back */
export const emailDirections = ["out", "in"] as const;
export type EmailDirection = (typeof emailDirections)[number];

/** Outbound: email · Inbound: a real reply, an out-of-office/auto reply, or a bounce (delivery failure) */
export const emailKinds = ["email", "reply", "auto_reply", "bounce"] as const;
export type EmailKind = (typeof emailKinds)[number];

/** Outbound: sent, then replied or bounced · Inbound: received */
export const emailStatuses = ["sent", "replied", "bounced", "received"] as const;
export type EmailStatus = (typeof emailStatuses)[number];

/**
 * Every email sent to a lead and every reply that came back, filed on the account. Inbound mail is
 * only stored when it belongs to a thread Insyder started; the rest of the inbox is never read into here.
 */
export const emailMessages = pgTable(
  "email_messages",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    contactId: text("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    mailboxId: text("mailbox_id").references(() => mailboxes.id, { onDelete: "set null" }),
    draftId: text("draft_id").references(() => drafts.id, { onDelete: "set null" }),
    /** The outbound email this one answers (inbound), or the message it replies to (outbound reply) */
    parentId: text("parent_id"),
    direction: text("direction").notNull().$type<EmailDirection>(),
    kind: text("kind").notNull().$type<EmailKind>().default("email"),
    status: text("status").notNull().$type<EmailStatus>(),
    fromEmail: text("from_email").notNull(),
    fromName: text("from_name"),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull().default(""),
    bodyText: text("body_text").notNull().default(""),
    /** First lines of the new text (quoted history removed), for lists */
    snippet: text("snippet").notNull().default(""),
    /** Gmail message id / Graph immutable id / Message-ID for SMTP */
    providerMessageId: text("provider_message_id").notNull(),
    /** Gmail thread id / Graph conversation id; null for SMTP */
    threadId: text("thread_id"),
    /** RFC 5322 Message-ID, e.g. "<abc@mail.gmail.com>" */
    internetMessageId: text("internet_message_id"),
    /** Who sent it from Insyder; null for inbound and for mail sent from the user's own inbox */
    sentByUserId: text("sent_by_user_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("email_messages_account_idx").on(t.accountId, t.occurredAt),
    index("email_messages_mailbox_thread_idx").on(t.mailboxId, t.threadId),
    index("email_messages_workspace_idx").on(t.workspaceId, t.direction, t.occurredAt),
    uniqueIndex("email_messages_provider_uidx").on(t.mailboxId, t.providerMessageId),
  ],
);
