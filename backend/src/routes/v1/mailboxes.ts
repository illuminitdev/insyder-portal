import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { hasCapability } from "../../auth/permissions.js";
import { authenticateRequired } from "../../middleware/authenticate.js";
import { loadMembership, requireCap } from "../../middleware/requireMembership.js";
import {
  completeOAuth,
  connectSmtp,
  disconnectMailbox,
  listMailboxes,
  providerAvailability,
  sendTestEmail,
  startOAuth,
  updateMailbox,
} from "../../services/mailboxes.js";
import { forbidden } from "../../utils/errors.js";

const port = z.coerce.number().int().min(1).max(65535);

/**
 * Mailboxes outreach is sent from (Settings → Email). A tenant admin connects Google or Microsoft by
 * signing in (OAuth), or any other provider with SMTP + IMAP details. Credentials never leave the server.
 */
export async function mailboxRoutes(app: FastifyInstance) {
  /** The workspace's mailboxes and which connect options this server offers. Never includes credentials. */
  app.get("/v1/workspaces/:workspaceId/mailboxes", { preHandler: authenticateRequired }, async (req) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const m = await loadMembership(req, workspaceId);
    // Senders (drafts) will pick a mailbox in later phases; only admins manage them
    if (!hasCapability(m.role, "manage_mailboxes") && !hasCapability(m.role, "drafts")) {
      throw forbidden("Missing capability: manage_mailboxes");
    }
    return {
      mailboxes: await listMailboxes(m.tenantId, m.workspaceId),
      providers: providerAvailability(),
      canManage: hasCapability(m.role, "manage_mailboxes"),
    };
  });

  /** Start "Connect Google / Microsoft": returns the provider's sign-in URL for the browser to open. */
  app.post("/v1/workspaces/:workspaceId/mailboxes/oauth/start", { preHandler: authenticateRequired }, async (req) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const m = await loadMembership(req, workspaceId);
    requireCap(m, "manage_mailboxes");
    const body = z
      .object({ provider: z.enum(["google", "microsoft"]), returnTo: z.string().max(300).optional(), loginHint: z.string().max(254).optional() })
      .parse(req.body);
    return { url: startOAuth({ tenantId: m.tenantId, workspaceId: m.workspaceId, userId: m.userId, ...body }) };
  });

  /**
   * Google / Microsoft redirect the browser here after sign-in. Public: the signed, short-lived state
   * says which workspace and admin started it. Always redirects back to the portal.
   */
  app.get("/v1/mailboxes/oauth/:provider/callback", async (req, reply) => {
    const { provider } = req.params as { provider: string };
    const q = req.query as Record<string, string | undefined>;
    const url = await completeOAuth(provider, {
      code: q.code,
      state: q.state,
      error: q.error,
      error_description: q.error_description,
    });
    return reply.redirect(url);
  });

  /** Connect any other provider with SMTP (sending) + IMAP (replies). Both logins are checked first. */
  app.post("/v1/workspaces/:workspaceId/mailboxes/smtp", { preHandler: authenticateRequired }, async (req) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const m = await loadMembership(req, workspaceId);
    requireCap(m, "manage_mailboxes");
    const body = z
      .object({
        email: z.string().max(254),
        displayName: z.string().max(120).nullish(),
        smtpHost: z.string().max(253),
        smtpPort: port,
        imapHost: z.string().max(253),
        imapPort: port,
        username: z.string().max(254).nullish(),
        password: z.string().min(1).max(500),
      })
      .parse(req.body);
    return { mailbox: await connectSmtp({ tenantId: m.tenantId, workspaceId: m.workspaceId, actorUserId: m.userId, ...body }) };
  });

  app.patch("/v1/workspaces/:workspaceId/mailboxes/:mailboxId", { preHandler: authenticateRequired }, async (req) => {
    const { workspaceId, mailboxId } = req.params as { workspaceId: string; mailboxId: string };
    const m = await loadMembership(req, workspaceId);
    requireCap(m, "manage_mailboxes");
    const body = z
      .object({
        displayName: z.string().max(120).nullish(),
        dailyLimit: z.number().int().min(1).max(500).optional(),
        timezone: z.string().max(64).optional(),
        sendStartHour: z.number().int().min(0).max(23).optional(),
        sendEndHour: z.number().int().min(1).max(24).optional(),
        sendDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
        signature: z.string().max(2000).nullish(),
        paused: z.boolean().optional(),
      })
      .parse(req.body);
    return { mailbox: await updateMailbox({ tenantId: m.tenantId, workspaceId: m.workspaceId, actorUserId: m.userId, mailboxId, ...body }) };
  });

  /** Send a test email from the mailbox (to the given address, or to the mailbox itself). */
  app.post("/v1/workspaces/:workspaceId/mailboxes/:mailboxId/test", { preHandler: authenticateRequired }, async (req) => {
    const { workspaceId, mailboxId } = req.params as { workspaceId: string; mailboxId: string };
    const m = await loadMembership(req, workspaceId);
    requireCap(m, "manage_mailboxes");
    const body = z.object({ to: z.string().max(254).nullish() }).parse(req.body ?? {});
    return sendTestEmail({ tenantId: m.tenantId, workspaceId: m.workspaceId, mailboxId, to: body.to });
  });

  app.delete("/v1/workspaces/:workspaceId/mailboxes/:mailboxId", { preHandler: authenticateRequired }, async (req) => {
    const { workspaceId, mailboxId } = req.params as { workspaceId: string; mailboxId: string };
    const m = await loadMembership(req, workspaceId);
    requireCap(m, "manage_mailboxes");
    await disconnectMailbox({ tenantId: m.tenantId, workspaceId: m.workspaceId, actorUserId: m.userId, mailboxId });
    return { ok: true };
  });
}
