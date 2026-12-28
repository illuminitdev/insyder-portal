import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { researchRuns } from "../../db/schema/index.js";
import { authenticateRequired } from "../../middleware/authenticate.js";
import { loadMembership } from "../../middleware/requireMembership.js";
import { notFound } from "../../utils/errors.js";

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
}
