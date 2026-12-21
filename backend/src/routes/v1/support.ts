import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { supportStatuses } from "../../db/schema/index.js";
import { authenticateRequired, requirePlatformAdmin } from "../../middleware/authenticate.js";
import { loadMembership, requireCap } from "../../middleware/requireMembership.js";
import {
  createTicket,
  forwardTicket,
  listInbox,
  listMyTickets,
  openTicket,
  replyToTicket,
  resetPasswordForTicket,
  setTicketStatus,
  type SupportViewer,
} from "../../services/support.js";

const message = z.string().trim().min(1, "Write a message").max(4000, "Keep the message under 4000 characters");
const newTicket = z.object({ subject: z.string().trim().min(1, "Add a subject").max(150), message });
const reply = z.object({ message });
const statusBody = z.object({ status: z.enum(supportStatuses) });
const inboxQuery = z.object({ status: z.enum(supportStatuses).default("open") });

const ticketId = (req: FastifyRequest) => (req.params as { id: string }).id;
const membership = (req: FastifyRequest) => loadMembership(req, (req.params as { workspaceId: string }).workspaceId);
const asMember = async (req: FastifyRequest): Promise<SupportViewer> => ({ kind: "member", m: await membership(req) });
const asPlatform = (req: FastifyRequest): SupportViewer => ({ kind: "platform", userId: req.actor!.userId });

/** "Contact" messages: members → tenant admin, tenant admins → platform admin. Nothing is emailed. */
export async function supportRoutes(app: FastifyInstance) {
  const ws = "/v1/workspaces/:workspaceId/support";
  const signedIn = { preHandler: authenticateRequired };

  app.get(ws, signedIn, async (req) => listMyTickets(await membership(req)));
  app.post(ws, signedIn, async (req) => createTicket(await membership(req), newTicket.parse(req.body)));
  app.get(`${ws}/inbox`, signedIn, async (req) => {
    const m = await membership(req);
    requireCap(m, "manage_membership");
    return listInbox({ kind: "member", m }, inboxQuery.parse(req.query).status);
  });
  app.get(`${ws}/:id`, signedIn, async (req) => openTicket(await asMember(req), ticketId(req)));
  app.post(`${ws}/:id/messages`, signedIn, async (req) =>
    replyToTicket(await asMember(req), ticketId(req), reply.parse(req.body).message),
  );
  app.post(`${ws}/:id/status`, signedIn, async (req) =>
    setTicketStatus(await asMember(req), ticketId(req), statusBody.parse(req.body).status),
  );
  app.post(`${ws}/:id/forward`, signedIn, async (req) => {
    const m = await membership(req);
    requireCap(m, "manage_membership");
    return forwardTicket(m, ticketId(req));
  });
  app.post(`${ws}/:id/reset-password`, signedIn, async (req) => {
    const m = await membership(req);
    requireCap(m, "manage_membership");
    return resetPasswordForTicket({ kind: "member", m }, ticketId(req));
  });

  const pf = "/v1/platform/support";
  const owner = { preHandler: requirePlatformAdmin };

  app.get(pf, owner, async (req) => listInbox(asPlatform(req), inboxQuery.parse(req.query).status));
  app.get(`${pf}/:id`, owner, async (req) => openTicket(asPlatform(req), ticketId(req)));
  app.post(`${pf}/:id/messages`, owner, async (req) =>
    replyToTicket(asPlatform(req), ticketId(req), reply.parse(req.body).message),
  );
  app.post(`${pf}/:id/status`, owner, async (req) =>
    setTicketStatus(asPlatform(req), ticketId(req), statusBody.parse(req.body).status),
  );
  app.post(`${pf}/:id/reset-password`, owner, async (req) => resetPasswordForTicket(asPlatform(req), ticketId(req)));
}
