import { boolean, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { tenants, users, workspaces } from "./identity.js";

/** issue: sent from Contact inside the portal · password_reset: sent from the login page, so the sender is unverified */
export const supportTicketKinds = ["issue", "password_reset"] as const;
export type SupportTicketKind = (typeof supportTicketKinds)[number];

/** Whose inbox it is in: the workspace's tenant admins, or the platform admin */
export const supportTargets = ["tenant", "platform"] as const;
export type SupportTarget = (typeof supportTargets)[number];

export const supportStatuses = ["open", "resolved"] as const;
export type SupportStatus = (typeof supportStatuses)[number];

/** Who wrote a message. Platform replies are shown as "Insyder team", never by personal name. */
export const supportSides = ["requester", "tenant_admin", "platform"] as const;
export type SupportSide = (typeof supportSides)[number];

/** A "Contact" conversation between one member and the people who can help them. In-app only. */
export const supportTickets = pgTable(
  "support_tickets",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    requesterUserId: text("requester_user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind").notNull().$type<SupportTicketKind>().default("issue"),
    target: text("target").notNull().$type<SupportTarget>(),
    status: text("status").notNull().$type<SupportStatus>().default("open"),
    subject: text("subject").notNull(),
    /** Something new for the inbox side / for the person who asked */
    inboxUnread: boolean("inbox_unread").notNull().default(true),
    requesterUnread: boolean("requester_unread").notNull().default(false),
    /** Set when a tenant admin passed it on to the platform admin; they keep seeing it */
    forwardedBy: text("forwarded_by"),
    forwardedAt: timestamp("forwarded_at", { withTimezone: true }),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("support_tickets_workspace_idx").on(t.workspaceId, t.status, t.lastMessageAt),
    index("support_tickets_target_idx").on(t.target, t.status, t.lastMessageAt),
    index("support_tickets_requester_idx").on(t.requesterUserId),
  ],
);

export const supportMessages = pgTable(
  "support_messages",
  {
    id: text("id").primaryKey(),
    ticketId: text("ticket_id")
      .notNull()
      .references(() => supportTickets.id),
    authorUserId: text("author_user_id").notNull(),
    side: text("side").notNull().$type<SupportSide>(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_messages_ticket_idx").on(t.ticketId, t.createdAt)],
);
