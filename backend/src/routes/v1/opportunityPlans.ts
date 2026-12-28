import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticateRequired } from "../../middleware/authenticate.js";
import { loadMembership, requireCap } from "../../middleware/requireMembership.js";
import {
  approveOpportunityPlan,
  estimateOpportunityPlan,
  generateOpportunityPlan,
  getOpportunityPlan,
  openDraftFromOpportunityPlan,
  updateOpportunityPlan,
} from "../../services/opportunityPlans.js";
import { validationError } from "../../utils/errors.js";
import { runIdempotent } from "../../utils/idempotency.js";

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

/** Feature 03 — AI Sales Strategist routes (/v1/opportunities/:id/plans & /v1/plans/:id/*). */
export async function opportunityPlanRoutes(app: FastifyInstance) {
  app.get("/v1/opportunities/:id/plans", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const wsId = resolveWorkspaceId(req);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return getOpportunityPlan(wsId, id);
  });

  app.get("/v1/opportunities/:id/plans/estimate", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const wsId = resolveWorkspaceId(req);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return estimateOpportunityPlan(wsId, id);
  });

  app.post("/v1/opportunities/:id/plans", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = z
      .object({
        workspaceId: z.string().trim().optional(),
        confirmCost: z.boolean().default(false),
        instruction: z.string().trim().max(1000).optional(),
      })
      .parse(req.body ?? {});

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "research");

    const idemKey = typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"].trim() : undefined;
    const out = await runIdempotent({
      workspaceId: wsId,
      routeKey: `POST:/v1/opportunities/${id}/plans`,
      idempotencyKey: idemKey,
      payload: { id, ...body },
      execute: async () => ({
        statusCode: 201,
        body: await generateOpportunityPlan(wsId, id, m.userId, body),
      }),
    });
    reply.status(out.statusCode);
    return out.body;
  });

  app.patch("/v1/plans/:id", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = z
      .object({
        workspaceId: z.string().trim().optional(),
        expectedVersion: z.coerce.number().int().min(1),
        sections: z.any(),
      })
      .parse(req.body);

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "qualify");
    return updateOpportunityPlan(wsId, id, { expectedVersion: body.expectedVersion, sections: body.sections }, m.userId);
  });

  app.post("/v1/plans/:id/approve", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = z
      .object({
        workspaceId: z.string().trim().optional(),
        expectedVersion: z.coerce.number().int().min(1),
        selectedActionKeys: z.array(z.string().trim().min(1)).default([]),
      })
      .parse(req.body);

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "tasks");

    const idemKey = typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"].trim() : undefined;
    const out = await runIdempotent({
      workspaceId: wsId,
      routeKey: `POST:/v1/plans/${id}/approve`,
      idempotencyKey: idemKey,
      payload: { id, ...body },
      execute: async () => ({
        statusCode: 200,
        body: await approveOpportunityPlan(wsId, id, body, m.userId),
      }),
    });
    reply.status(out.statusCode);
    return out.body;
  });

  app.post("/v1/plans/:id/draft", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = z.object({ workspaceId: z.string().trim().optional() }).parse(req.body ?? {});
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "drafts");
    const idemKey = typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"].trim() : undefined;
    const out = await runIdempotent({
      workspaceId: wsId,
      routeKey: `POST:/v1/plans/${id}/draft`,
      idempotencyKey: idemKey,
      payload: { id, ...body },
      execute: async () => ({
        statusCode: 201,
        body: await openDraftFromOpportunityPlan(wsId, id, m.userId),
      }),
    });
    reply.status(out.statusCode);
    return out.body;
  });
}
