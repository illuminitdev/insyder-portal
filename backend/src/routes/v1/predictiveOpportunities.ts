import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { predictiveScoreBands, predictiveStages } from "../../db/schema/index.js";
import { authenticateRequired } from "../../middleware/authenticate.js";
import { loadMembership, requireCap } from "../../middleware/requireMembership.js";
import {
  deletePredictiveOpportunity,
  listPredictiveOpportunities,
  logPredictiveOpportunityActivity,
  recomputeWorkspaceOpportunities,
  reviewPredictiveOpportunity,
  runOpportunityDetection,
  updatePredictiveEstimate,
} from "../../services/predictiveOpportunities.js";
import { unprocessable, validationError } from "../../utils/errors.js";
import { runIdempotent } from "../../utils/idempotency.js";

function parseField<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const res = schema.safeParse(data);
  if (!res.success) {
    throw unprocessable(
      res.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; "),
      { issues: res.error.issues.map((i) => ({ path: i.path, message: i.message })) },
    );
  }
  return res.data as z.output<S>;
}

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

/** Feature 02 — Predictive Opportunity Engine routes under /v1/opportunities. */
export async function predictiveOpportunityRoutes(app: FastifyInstance) {
  app.get("/v1/opportunities", { preHandler: authenticateRequired }, async (req) => {
    const q = z
      .object({
        workspaceId: z.string().trim().optional(),
        marketId: z.string().trim().optional(),
        ownerId: z.string().trim().optional(),
        playbookId: z.string().trim().optional(),
        stage: z.enum(predictiveStages).optional(),
        scoreBand: z.enum(predictiveScoreBands).optional(),
      })
      .parse(req.query ?? {});

    const wsId = resolveWorkspaceId(req, q.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");

    return listPredictiveOpportunities(wsId, {
      marketId: q.marketId,
      ownerId: q.ownerId,
      playbookId: q.playbookId,
      stage: q.stage,
      scoreBand: q.scoreBand,
    });
  });

  app.post("/v1/opportunities/detect", { preHandler: authenticateRequired }, async (req, reply) => {
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        playbook: z
          .object({
            offerId: z.string().trim().optional(),
            marketId: z.string().trim().nullable().optional(),
            playbookId: z.string().trim().optional(),
            primaryEventType: z.string().trim().optional(),
            supportingEventTypes: z.array(z.string().trim()).optional(),
            targetIndustries: z.array(z.string().trim()).optional(),
            targetSizeBands: z.array(z.string().trim()).optional(),
          })
          .optional(),
      }),
      req.body ?? {},
    );

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "discover");

    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined;

    const outcome = await runIdempotent({
      workspaceId: wsId,
      routeKey: "POST /v1/opportunities/detect",
      idempotencyKey,
      payload: body,
      execute: async () => {
        const res = await runOpportunityDetection({
          tenantId: m.tenantId,
          workspaceId: wsId,
          userId: m.userId,
          playbook: body.playbook,
        });
        return { statusCode: 202, body: res };
      },
    });

    reply.status(outcome.statusCode);
    return outcome.body;
  });

  app.post("/v1/opportunities/recompute", { preHandler: authenticateRequired }, async (req) => {
    const body = parseField(
      z.object({ workspaceId: z.string().trim().optional() }),
      req.body ?? {},
    );
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "discover");
    await recomputeWorkspaceOpportunities({
      tenantId: m.tenantId,
      workspaceId: wsId,
      userId: m.userId,
    });
    return { recomputed: true };
  });

  app.post("/v1/opportunities/:id/reviews", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        decision: z.enum(["accept", "request_research", "dismiss", "reopen"]),
        reason: z.string().trim().max(500).optional(),
        ownerId: z.string().trim().optional(),
        version: z.coerce.number().int().min(1),
      }),
      req.body ?? {},
    );

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, body.decision === "accept" ? "accept" : "review_evidence");

    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined;

    const outcome = await runIdempotent({
      workspaceId: wsId,
      routeKey: `POST /v1/opportunities/${id}/reviews`,
      idempotencyKey,
      payload: body,
      execute: async () => {
        const updated = await reviewPredictiveOpportunity({
          workspaceId: wsId,
          opportunityId: id,
          actorId: m.userId,
          decision: body.decision,
          reason: body.reason,
          ownerId: body.ownerId,
          version: body.version,
        });
        return { statusCode: 200, body: updated };
      },
    });

    reply.status(outcome.statusCode);
    return outcome.body;
  });

  app.post("/v1/opportunities/:id/activities", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        kind: z.enum(["meeting", "buyer_confirmation", "won", "lost"]),
        note: z.string().trim().max(1000).optional(),
      }),
      req.body ?? {},
    );

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "qualify");

    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined;
    const outcome = await runIdempotent({
      workspaceId: wsId,
      routeKey: `POST /v1/opportunities/${id}/activities`,
      idempotencyKey,
      payload: body,
      execute: async () => ({
        statusCode: 200,
        body: await logPredictiveOpportunityActivity({
          workspaceId: wsId,
          opportunityId: id,
          actorId: m.userId,
          kind: body.kind,
          note: body.note,
        }),
      }),
    });
    reply.status(outcome.statusCode);
    return outcome.body;
  });

  app.patch("/v1/opportunities/:id/estimate", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        version: z.coerce.number().int().min(1),
        estimateAmount: z.number().int().nonnegative().nullable(),
        estimateCurrency: z.string().trim().min(3).max(6).optional(),
        estimateBasis: z.string().trim().max(300).nullable().optional(),
        estimateLabel: z.enum(["estimate", "confirmed"]).nullable().optional(),
        buyingWindow: z.string().trim().max(120).nullable().optional(),
      }),
      req.body ?? {},
    );

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");

    return updatePredictiveEstimate({
      workspaceId: wsId,
      opportunityId: id,
      version: body.version,
      estimateAmount: body.estimateAmount,
      estimateCurrency: body.estimateCurrency,
      estimateBasis: body.estimateBasis,
      estimateLabel: body.estimateLabel,
      buyingWindow: body.buyingWindow,
    });
  });

  app.delete("/v1/opportunities/:id", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const wsId = resolveWorkspaceId(req);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return deletePredictiveOpportunity(wsId, id);
  });
}
