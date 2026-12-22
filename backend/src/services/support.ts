import { and, asc, count, desc, eq, gte, isNotNull, isNull, ne, or, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "../db/client.js";
import {
  memberships,
  sessions,
  supportMessages,
  supportTickets,
  tenants,
  users,
  workspaces,
  type SupportSide,
  type SupportStatus,
  type SupportTarget,
  type SupportTicketKind,
} from "../db/schema/index.js";
import { hashPassword } from "../auth/password.js";
import { forgetUserSessions } from "../auth/session.js";
import type { MembershipContext } from "../middleware/requireMembership.js";
import { conflict, forbidden, notFound, rateLimited, validationError } from "../utils/errors.js";
import { newId } from "../utils/ids.js";
import { tempPassword } from "../utils/tempPassword.js";
import { writeAudit } from "./audit.js";
import { resetMemberPassword } from "./memberships.js";

const MAX_LISTED = 200;
const MAX_NEW_PER_HOUR = 10;

/** Who is looking: a workspace member (their role decides what they see) or the platform admin. */
export type SupportViewer = { kind: "member"; m: MembershipContext } | { kind: "platform"; userId: string };

const viewerId = (v: SupportViewer) => (v.kind === "member" ? v.m.userId : v.userId);

/* ---------- who a message goes to ---------- */

async function hasTenantAdmin(workspaceId: string, exceptUserId: string) {
  const [row] = await getDb()
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.role, "tenant_admin"),
        ne(memberships.userId, exceptUserId),
        isNull(memberships.revokedAt),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Members write to their tenant admin; tenant admins (and workspaces without one) to the platform admin. */
export async function contactTarget(m: MembershipContext): Promise<SupportTarget> {
  if (m.role === "tenant_admin") return "platform";
  return (await hasTenantAdmin(m.workspaceId, m.userId)) ? "tenant" : "platform";
}

/* ---------- reading ---------- */

/** Tickets in the viewer's inbox. Tenant admins keep seeing the ones they forwarded. */
function inboxScope(v: SupportViewer): SQL {
  if (v.kind === "platform") return eq(supportTickets.target, "platform");
  return and(
    eq(supportTickets.workspaceId, v.m.workspaceId),
    ne(supportTickets.requesterUserId, v.m.userId),
    or(eq(supportTickets.target, "tenant"), isNotNull(supportTickets.forwardedAt)),
  )!;
}

function mineScope(m: MembershipContext): SQL {
  return and(eq(supportTickets.workspaceId, m.workspaceId), eq(supportTickets.requesterUserId, m.userId))!;
}

function selectTickets(where: SQL | undefined) {
  const forwarder = alias(users, "forwarder");
  return getDb()
    .select({
      id: supportTickets.id,
      tenantId: supportTickets.tenantId,
      workspaceId: supportTickets.workspaceId,
      kind: supportTickets.kind,
      target: supportTickets.target,
      status: supportTickets.status,
      subject: supportTickets.subject,
      inboxUnread: supportTickets.inboxUnread,
      requesterUnread: supportTickets.requesterUnread,
      requesterUserId: supportTickets.requesterUserId,
      requesterName: users.name,
      requesterEmail: users.email,
      requesterRole: memberships.role,
      companyName: tenants.name,
      workspaceName: workspaces.name,
      forwardedAt: supportTickets.forwardedAt,
      forwardedByName: forwarder.name,
      lastMessageAt: supportTickets.lastMessageAt,
      createdAt: supportTickets.createdAt,
    })
    .from(supportTickets)
    .innerJoin(users, eq(users.id, supportTickets.requesterUserId))
    .innerJoin(tenants, eq(tenants.id, supportTickets.tenantId))
    .innerJoin(workspaces, eq(workspaces.id, supportTickets.workspaceId))
    .leftJoin(
      memberships,
      and(eq(memberships.workspaceId, supportTickets.workspaceId), eq(memberships.userId, supportTickets.requesterUserId)),
    )
    .leftJoin(forwarder, eq(forwarder.id, supportTickets.forwardedBy))
    .where(where)
    .orderBy(desc(supportTickets.lastMessageAt))
    .limit(MAX_LISTED);
}
type TicketRow = Awaited<ReturnType<typeof selectTickets>>[number];

const ownTarget = (v: SupportViewer): SupportTarget => (v.kind === "platform" ? "platform" : "tenant");
const isRequester = (t: TicketRow, v: SupportViewer) => t.requesterUserId === viewerId(v);

/** A ticket as one viewer sees it: `unread` and `mine` are theirs. */
function present(t: TicketRow, v: SupportViewer) {
  const mine = isRequester(t, v);
  return {
    id: t.id,
    kind: t.kind,
    target: t.target,
    status: t.status,
    subject: t.subject,
    requesterName: t.requesterName,
    requesterEmail: t.requesterEmail,
    requesterRole: t.requesterRole,
    companyName: t.companyName,
    workspaceName: t.workspaceName,
    forwardedAt: t.forwardedAt,
    forwardedByName: t.forwardedByName,
    lastMessageAt: t.lastMessageAt,
    createdAt: t.createdAt,
    mine,
    unread: mine ? t.requesterUnread : t.inboxUnread && t.target === ownTarget(v),
  };
}

export async function listMyTickets(m: MembershipContext) {
  const [goesTo, rows] = await Promise.all([contactTarget(m), selectTickets(mineScope(m))]);
  return { goesTo, tickets: rows.map((t) => present(t, { kind: "member", m })) };
}

function unreadInInbox(v: SupportViewer): SQL {
  return and(
    eq(supportTickets.status, "open"),
    eq(supportTickets.inboxUnread, true),
    eq(supportTickets.target, ownTarget(v)),
  )!;
}

export async function listInbox(v: SupportViewer, status: SupportStatus) {
  const db = getDb();
  const scope = inboxScope(v);
  const [rows, byStatus, [unread]] = await Promise.all([
    selectTickets(and(scope, eq(supportTickets.status, status))),
    db.select({ status: supportTickets.status, n: count() }).from(supportTickets).where(scope).groupBy(supportTickets.status),
    db.select({ n: count() }).from(supportTickets).where(and(scope, unreadInInbox(v))),
  ]);
  const of = (s: SupportStatus) => Number(byStatus.find((c) => c.status === s)?.n ?? 0);
  return {
    counts: { open: of("open"), resolved: of("resolved"), unread: Number(unread?.n ?? 0) },
    tickets: rows.map((t) => present(t, v)),
  };
}

/** One ticket the viewer may open; 404 otherwise, so guessed ids reveal nothing. */
async function loadTicket(v: SupportViewer, id: string): Promise<TicketRow> {
  const scope =
    v.kind === "platform"
      ? inboxScope(v)
      : v.m.role === "tenant_admin"
        ? or(mineScope(v.m), inboxScope(v))
        : mineScope(v.m);
  const [row] = await selectTickets(and(eq(supportTickets.id, id), scope));
  if (!row) throw notFound("Message not found");
  return row;
}

/** The conversation; opening it marks it read for the viewer. */
export async function openTicket(v: SupportViewer, id: string) {
  const db = getDb();
  const t = await loadTicket(v, id);
  const messages = await db
    .select({
      id: supportMessages.id,
      side: supportMessages.side,
      body: supportMessages.body,
      createdAt: supportMessages.createdAt,
      authorUserId: supportMessages.authorUserId,
      name: users.name,
    })
    .from(supportMessages)
    .leftJoin(users, eq(users.id, supportMessages.authorUserId))
    .where(eq(supportMessages.ticketId, id))
    .orderBy(asc(supportMessages.createdAt));
  const ticket = present(t, v);
  if (ticket.unread) {
    await db
      .update(supportTickets)
      .set(ticket.mine ? { requesterUnread: false } : { inboxUnread: false })
      .where(eq(supportTickets.id, id));
  }
  return {
    ticket: { ...ticket, unread: false },
    messages: messages.map((msg) => ({
      id: msg.id,
      side: msg.side,
      body: msg.body,
      createdAt: msg.createdAt,
      mine: msg.authorUserId === viewerId(v),
      authorName: msg.side === "platform" ? "Insyder team" : (msg.name ?? "Former member"),
    })),
  };
}

/* ---------- writing ---------- */

async function insertTicket(input: {
  tenantId: string;
  workspaceId: string;
  requesterUserId: string;
  kind: SupportTicketKind;
  target: SupportTarget;
  subject: string;
  body: string;
}) {
  const db = getDb();
  const { body, ...ticket } = input;
  const id = newId("sup");
  await db.insert(supportTickets).values({ id, ...ticket });
  await db.insert(supportMessages).values({
    id: newId("spm"),
    ticketId: id,
    authorUserId: input.requesterUserId,
    side: "requester",
    body,
  });
  return id;
}

export async function createTicket(m: MembershipContext, input: { subject: string; message: string }) {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const [recent] = await getDb()
    .select({ n: count() })
    .from(supportTickets)
    .where(and(eq(supportTickets.requesterUserId, m.userId), gte(supportTickets.createdAt, hourAgo)));
  if (Number(recent?.n ?? 0) >= MAX_NEW_PER_HOUR) {
    throw rateLimited("You've sent a lot of messages in the last hour. Reply in an existing one, or try again later.");
  }
  const target = await contactTarget(m);
  const id = await insertTicket({
    tenantId: m.tenantId,
    workspaceId: m.workspaceId,
    requesterUserId: m.userId,
    kind: "issue",
    target,
    subject: input.subject,
    body: input.message,
  });
  return { id, target };
}

function sideOf(t: TicketRow, v: SupportViewer): SupportSide {
  if (isRequester(t, v)) return "requester";
  return v.kind === "platform" ? "platform" : "tenant_admin";
}

export async function replyToTicket(v: SupportViewer, id: string, body: string) {
  const db = getDb();
  const t = await loadTicket(v, id);
  const side = sideOf(t, v);
  const now = new Date();
  await db.insert(supportMessages).values({ id: newId("spm"), ticketId: id, authorUserId: viewerId(v), side, body, createdAt: now });
  await db
    .update(supportTickets)
    .set(
      side === "requester"
        ? // Writing again means it isn't solved yet
          { lastMessageAt: now, inboxUnread: true, status: "open" as const }
        : { lastMessageAt: now, requesterUnread: true, ...(t.target === ownTarget(v) ? { inboxUnread: false } : {}) },
    )
    .where(eq(supportTickets.id, id));
  return { ok: true };
}

export async function setTicketStatus(v: SupportViewer, id: string, status: SupportStatus) {
  const t = await loadTicket(v, id);
  if (t.status === status) return { ok: true };
  await getDb()
    .update(supportTickets)
    .set({ status, ...(isRequester(t, v) ? {} : { requesterUnread: true }) })
    .where(eq(supportTickets.id, id));
  return { ok: true };
}

/** Tenant admin passes a member's message on to the platform admin, who then answers the member directly. */
export async function forwardTicket(m: MembershipContext, id: string) {
  const t = await loadTicket({ kind: "member", m }, id);
  if (m.role !== "tenant_admin" || t.requesterUserId === m.userId) {
    throw forbidden("Only a tenant admin can forward a member's message");
  }
  if (t.target === "platform") throw conflict("This message was already forwarded");
  const now = new Date();
  await getDb()
    .update(supportTickets)
    .set({ target: "platform", forwardedBy: m.userId, forwardedAt: now, lastMessageAt: now, inboxUnread: true, status: "open" })
    .where(eq(supportTickets.id, id));
  await writeAudit({
    tenantId: t.tenantId,
    workspaceId: t.workspaceId,
    actorUserId: m.userId,
    action: "support.forwarded",
    entityType: "support_ticket",
    entityId: id,
  });
  return { ok: true };
}

/* ---------- forgotten passwords ---------- */

/**
 * "Reset password" on the login page. Anyone can type any email there, so this only files a request
 * for an admin to check; nothing about the account changes. Unknown emails are silently ignored, and
 * a person has at most one open request. The route answers the same way in every case.
 */
export async function requestPasswordHelp(email: string, note?: string) {
  const db = getDb();
  const [user] = await db
    .select({ id: users.id, isPlatformAdmin: users.isPlatformAdmin })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()))
    .limit(1);
  if (!user || user.isPlatformAdmin) return;

  const [mine, [waiting]] = await Promise.all([
    db
      .select({ tenantId: memberships.tenantId, workspaceId: memberships.workspaceId, role: memberships.role })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .where(
        and(
          eq(memberships.userId, user.id),
          isNull(memberships.revokedAt),
          isNull(workspaces.deletedAt),
          isNull(tenants.deletedAt),
        ),
      )
      .orderBy(asc(memberships.createdAt)),
    db
      .select({ id: supportTickets.id })
      .from(supportTickets)
      .where(
        and(
          eq(supportTickets.requesterUserId, user.id),
          eq(supportTickets.kind, "password_reset"),
          eq(supportTickets.status, "open"),
        ),
      )
      .limit(1),
  ]);
  if (!mine[0] || waiting) return;

  // A tenant admin only gets requests from their own company's members, not from other admins
  let place = mine[0];
  let target: SupportTarget = "platform";
  const oneCompany = new Set(mine.map((x) => x.tenantId)).size === 1;
  if (oneCompany && !mine.some((x) => x.role === "tenant_admin")) {
    for (const x of mine) {
      if (await hasTenantAdmin(x.workspaceId, user.id)) {
        place = x;
        target = "tenant";
        break;
      }
    }
  }
  await insertTicket({
    tenantId: place.tenantId,
    workspaceId: place.workspaceId,
    requesterUserId: user.id,
    kind: "password_reset",
    target,
    subject: "Password reset request",
    body: note?.trim() || "I can't log in and need a new password.",
  });
}

/**
 * Answer a password request: a temporary password, returned once for the admin to pass on. The person
 * is signed out everywhere and must choose their own password at the next login.
 */
export async function resetPasswordForTicket(v: SupportViewer, id: string) {
  const db = getDb();
  const t = await loadTicket(v, id);
  if (isRequester(t, v)) throw forbidden("You can't answer your own password request");
  if (t.kind !== "password_reset") throw validationError("This message isn't a password request");
  if (t.status !== "open") throw conflict("This request was already handled");
  if (t.target !== ownTarget(v)) throw forbidden("This request was forwarded to the Insyder team");

  const password = tempPassword();
  if (v.kind === "member") {
    const [member] = await db
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.workspaceId, t.workspaceId),
          eq(memberships.userId, t.requesterUserId),
          isNull(memberships.revokedAt),
        ),
      )
      .limit(1);
    if (!member) throw notFound("This person is no longer a member of the workspace");
    await resetMemberPassword({
      tenantId: v.m.tenantId,
      workspaceId: v.m.workspaceId,
      membershipId: member.id,
      newPassword: password,
      actorUserId: v.m.userId,
      mustChangePassword: true,
    });
  } else {
    const [person] = await db
      .select({ isPlatformAdmin: users.isPlatformAdmin })
      .from(users)
      .where(eq(users.id, t.requesterUserId))
      .limit(1);
    if (!person || person.isPlatformAdmin) throw forbidden("This account's password can't be reset here");
    await db
      .update(users)
      .set({ passwordHash: await hashPassword(password), mustChangePassword: true, passwordChangedAt: new Date() })
      .where(eq(users.id, t.requesterUserId));
    await db.delete(sessions).where(eq(sessions.userId, t.requesterUserId));
    forgetUserSessions(t.requesterUserId);
    await writeAudit({
      tenantId: t.tenantId,
      workspaceId: t.workspaceId,
      actorUserId: v.userId,
      action: "support.password_reset",
      entityType: "user",
      entityId: t.requesterUserId,
    });
  }
  await replyToTicket(v, id, "A temporary password was issued.");
  await db.update(supportTickets).set({ status: "resolved" }).where(eq(supportTickets.id, id));
  return { email: t.requesterEmail, tempPassword: password };
}

/* ---------- bell ---------- */

/** Unread messages for the member's bell: new in their inbox (tenant admin), and answers to their own. */
export async function unreadSupportFor(m: MembershipContext) {
  const unread = (where: SQL | undefined) =>
    getDb()
      .select({ id: supportTickets.id, subject: supportTickets.subject, name: users.name, at: supportTickets.lastMessageAt })
      .from(supportTickets)
      .innerJoin(users, eq(users.id, supportTickets.requesterUserId))
      .where(where)
      .orderBy(desc(supportTickets.lastMessageAt))
      .limit(50);
  const v: SupportViewer = { kind: "member", m };
  const [inbox, replies] = await Promise.all([
    m.role === "tenant_admin" ? unread(and(inboxScope(v), unreadInInbox(v))) : Promise.resolve([]),
    unread(and(mineScope(m), eq(supportTickets.requesterUnread, true))),
  ]);
  return { inbox, replies };
}
