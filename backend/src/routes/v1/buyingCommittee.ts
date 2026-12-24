import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  committeeInfluenceLevels,
  committeeMemberStatuses,
  committeeRelationshipConfidences,
  committeeRelationshipKinds,
  committeeRoleStatuses,
} from "../../db/schema/index.js";
import { authenticateRequired } from "../../middleware/authenticate.js";
import { loadMembership, requireCap } from "../../middleware/requireMembership.js";
import {
  createCommitteeGapTask,
  getBuyingCommittee,
  suggestBuyingCommittee,
  updateBuyingCommittee,
} from "../../services/buyingCommittee.js";
import { validationError } from "../../utils/errors.js";

function resolveWorkspaceId(req: FastifyRequest, explicit?: string): string {
  const headerWs = typeof req.headers["x-workspace-id"] === "string" ? req.headers["x-workspace-id"].trim() : "";
  const queryWs =
    req.query && typeof (req.query as Record<string, unknown>).workspaceId === "string"
      ? String((req.query as Record<string, unknown>).workspaceId).trim()
      : "";
  const ws = (explicit ?? "").trim() || queryWs || headerWs;
  if (!ws) throw validationError("workspaceId is required.");
  return ws;
}

const patchBodySchema = z.object({
  workspaceId: z.string().trim().optional(),
  addRole: z
    .object({
      roleLabel: z.string().trim().min(1).max(120),
      required: z.boolean().optional(),
    })
    .optional(),
  updateRole: z
    .object({
      roleId: z.string().trim().min(1),
      status: z.enum(committeeRoleStatuses).optional(),
      required: z.boolean().optional(),
      gapReason: z.string().trim().max(500).nullable().optional(),
    })
    .optional(),
  addMember: z
    .object({
      contactId: z.string().trim().nullable().optional(),
      personName: z.string().trim().min(1).max(160),
      personTitle: z.string().trim().max(160).nullable().optional(),
      roleKey: z.string().trim().min(1).max(80),
      status: z.enum(committeeMemberStatuses).optional(),
      responsibilities: z.string().trim().max(600).nullable().optional(),
      priorities: z.string().trim().max(600).nullable().optional(),
      influence: z.enum(committeeInfluenceLevels).optional(),
      influenceRationale: z.string().trim().max(600).nullable().optional(),
      nextAction: z.string().trim().max(400).nullable().optional(),
      verificationNote: z.string().trim().max(400).nullable().optional(),
    })
    .optional(),
  updateMember: z
    .object({
      memberId: z.string().trim().min(1),
      status: z.enum(committeeMemberStatuses).optional(),
      roleKey: z.string().trim().min(1).max(80).optional(),
      responsibilities: z.string().trim().max(600).nullable().optional(),
      priorities: z.string().trim().max(600).nullable().optional(),
      influence: z.enum(committeeInfluenceLevels).optional(),
      influenceRationale: z.string().trim().max(600).nullable().optional(),
      nextAction: z.string().trim().max(400).nullable().optional(),
      verificationNote: z.string().trim().max(400).nullable().optional(),
      employerChanged: z.boolean().optional(),
    })
    .optional(),
  addRelationship: z
    .object({
      fromMemberId: z.string().trim().min(1),
      toMemberId: z.string().trim().min(1),
      kind: z.enum(committeeRelationshipKinds),
      confidence: z.enum(committeeRelationshipConfidences).optional(),
      note: z.string().trim().max(400).nullable().optional(),
    })
    .optional(),
  removeRelationshipId: z.string().trim().min(1).optional(),
  removeMemberId: z.string().trim().min(1).optional(),
});

/** Feature 04 — Buying Committee Intelligence routes under /v1/opportunities/:id/committee. */
export async function buyingCommitteeRoutes(app: FastifyInstance) {
  app.get("/v1/opportunities/:id/committee", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const wsId = resolveWorkspaceId(req);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return getBuyingCommittee(wsId, id);
  });

  app.patch("/v1/opportunities/:id/committee", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = patchBodySchema.parse(req.body ?? {});
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return updateBuyingCommittee(wsId, id, body, m.userId);
  });

  app.post("/v1/opportunities/:id/committee/suggest", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = z.object({ workspaceId: z.string().trim().optional() }).parse(req.body ?? {});
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return suggestBuyingCommittee(wsId, id, m.userId);
  });

  app.post("/v1/opportunities/:id/committee/gap-task", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = z
      .object({
        workspaceId: z.string().trim().optional(),
        roleKey: z.string().trim().min(1),
      })
      .parse(req.body);
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    const res = await createCommitteeGapTask(wsId, id, body.roleKey, m.userId);
    reply.status(201);
    return res;
  });
}
