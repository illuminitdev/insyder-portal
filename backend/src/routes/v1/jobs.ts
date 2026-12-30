import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { markets, researchRuns, type MarketCriteria } from "../../db/schema/index.js";
import { authenticateRequired } from "../../middleware/authenticate.js";
import { loadMembership, requireCap } from "../../middleware/requireMembership.js";
import { conflict, notFound, validationError } from "../../utils/errors.js";
import { runIdempotent } from "../../utils/idempotency.js";
import { reserveResearchBudget } from "../../services/budget.js";
import { executeMarketCreation, type MarketCreationJobData } from "../../services/markets.js";
import { getBoss, JOB_MARKET_CREATE, wakeWorkers } from "../../jobs/queue.js";

function mapJobState(status: string): "queued" | "running" | "complete" | "partial" | "failed" {
  switch (status) {
    case "queued":
      return "queued";
    case "running":
      return "running";
    case "completed":
    case "complete":
      return "complete";
    case "partial":
      return "partial";
    default:
      return "failed";
  }
}

/** Shared async job status endpoint (Shared Contract §8): GET /v1/jobs/:id */
export async function jobRoutes(app: FastifyInstance) {
  app.get("/v1/jobs/:id", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const db = getDb();
    const [run] = await db.select().from(researchRuns).where(eq(researchRuns.id, id)).limit(1);
    if (!run) throw notFound("Job not found");

    // Enforce workspace isolation (throws 403 if actor has no membership in run.workspaceId)
    await loadMembership(req, run.workspaceId);

    let result: unknown = null;
    if (run.resultJson) {
      try {
        result = JSON.parse(run.resultJson);
      } catch {
        result = run.resultJson;
      }
    }

    return {
      id: run.id,
      workspaceId: run.workspaceId,
      mode: run.mode,
      status: mapJobState(run.status),
      canManualRetry: mapJobState(run.status) === "failed",
      progressPct: run.progressPct,
      reservedUnits: run.budgetReserved,
      chargedUnits: run.budgetActual ?? null,
      result,
      error: run.errorMessage
        ? { code: run.errorCode ?? "job_failed", message: run.errorMessage }
        : null,
      createdAt: run.createdAt.toISOString(),
      startedAt: run.startedAt?.toISOString() ?? null,
      completedAt: run.completedAt?.toISOString() ?? null,
    };
  });

  app.post("/v1/jobs/:id/retry", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const db = getDb();
    const [run] = await db.select().from(researchRuns).where(eq(researchRuns.id, id)).limit(1);
    if (!run) throw notFound("Job not found");

    const m = await loadMembership(req, run.workspaceId);
    requireCap(m, "discover");

    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined;

    const out = await runIdempotent<{ id: string; status: string }>({
      workspaceId: run.workspaceId,
      routeKey: `POST /v1/jobs/${id}/retry`,
      idempotencyKey,
      payload: { jobId: id },
      execute: async () => {
        if (mapJobState(run.status) !== "failed") {
          throw conflict("Only failed jobs can be retried.");
        }
        if (run.mode !== "market_discovery") {
          throw validationError(`Manual retry is not supported for job mode "${run.mode}".`);
        }

        const [market] = await db
          .select()
          .from(markets)
          .where(eq(markets.lastJobId, run.id))
          .limit(1);
        if (!market) throw notFound("Associated market not found for retry");

        const reservedUnits = Math.max(1, run.budgetReserved);
        await reserveResearchBudget(m.tenantId, reservedUnits);
        await db
          .update(researchRuns)
          .set({
            status: "queued",
            progressPct: 0,
            errorCode: null,
            errorMessage: null,
            completedAt: null,
          })
          .where(eq(researchRuns.id, run.id));

        const jobData: MarketCreationJobData = {
          tenantId: m.tenantId,
          workspaceId: run.workspaceId,
          userId: m.userId,
          marketId: market.id,
          jobId: run.id,
          reviewedCriteria: market.reviewedCriteriaJson as MarketCriteria,
          reservedUnits,
        };

        if (!process.env.VITEST) {
          try {
            const boss = await getBoss();
            await boss.send(JOB_MARKET_CREATE, jobData, {
              singletonKey: `${run.id}:retry:${Date.now()}`,
              retryLimit: 3,
              retryBackoff: true,
            });
            wakeWorkers();
            return { statusCode: 202, body: { id: run.id, status: "queued" as const } };
          } catch {
            // Fall back to inline execution if pg-boss is unavailable
          }
        }

        const done = await executeMarketCreation(jobData);
        return { statusCode: 202, body: { id: run.id, status: done.status } };
      },
    });

    reply.status(out.statusCode);
    return out.body;
  });
}
