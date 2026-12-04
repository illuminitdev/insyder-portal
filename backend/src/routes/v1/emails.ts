import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { hasCapability } from "../../auth/permissions.js";
import { enqueueEmailSync, nextSyncDelay } from "../../jobs/emailQueue.js";
import { authenticateRequired } from "../../middleware/authenticate.js";
import { loadMembership, requireCap } from "../../middleware/requireMembership.js";
import { listAccountEmails, sendEmail } from "../../services/emails.js";
import { syncMailbox } from "../../services/emailSync.js";
import { listMailboxes } from "../../services/mailboxes.js";
import { AppError } from "../../utils/errors.js";
import { MailError } from "../../providers/email/types.js";

const wsQuery = z.object({ workspaceId: z.string() });

/** Outreach email on an account: the conversation with its contacts, and sending from a connected mailbox. */
export async function emailRoutes(app: FastifyInstance) {
  app.get("/v1/accounts/:accountId/emails", { preHandler: authenticateRequired }, async (req) => {
    const { accountId } = req.params as { accountId: string };
    const m = await loadMembership(req, wsQuery.parse(req.query).workspaceId);
    return { messages: await listAccountEmails(m, accountId), canSend: hasCapability(m.role, "drafts") };
  });

  /** Send a new email to a contact, an approved draft, or a reply in an existing conversation. */
  app.post("/v1/accounts/:accountId/emails", { preHandler: authenticateRequired }, async (req) => {
    const { accountId } = req.params as { accountId: string };
    const m = await loadMembership(req, wsQuery.parse(req.query).workspaceId);
    requireCap(m, "drafts");
    const body = z
      .object({
        mailboxId: z.string().max(64).nullish(),
        contactId: z.string().max(64).nullish(),
        subject: z.string().max(300).nullish(),
        body: z.string().max(20_000).nullish(),
        draftId: z.string().max(64).nullish(),
        replyToId: z.string().max(64).nullish(),
      })
      .parse(req.body);
    const { message, mailboxId } = await sendEmail({ m, accountId, ...body });
    // Start looking for the reply (first check in 15 minutes)
    await enqueueEmailSync(mailboxId, nextSyncDelay(new Date())!).catch((err) =>
      console.error("[emails] could not queue the reply check:", err instanceof Error ? err.message : err),
    );
    return { message };
  });

  /** "Check for replies now" (Settings → Email): runs the reply check for one mailbox straight away. */
  app.post("/v1/workspaces/:workspaceId/mailboxes/:mailboxId/sync", { preHandler: authenticateRequired }, async (req) => {
    const { workspaceId, mailboxId } = req.params as { workspaceId: string; mailboxId: string };
    const m = await loadMembership(req, workspaceId);
    requireCap(m, "manage_mailboxes");
    const own = (await listMailboxes(m.tenantId, m.workspaceId)).find((x) => x.id === mailboxId);
    if (!own) throw new AppError(404, "Mailbox not found", "not_found");
    try {
      const result = await syncMailbox(mailboxId);
      const mailbox = (await listMailboxes(m.tenantId, m.workspaceId)).find((x) => x.id === mailboxId)!;
      return { result, mailbox };
    } catch (err) {
      if (err instanceof MailError) throw new AppError(502, err.message, "sync_failed");
      throw err;
    }
  });
}
