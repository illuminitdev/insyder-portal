import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticateRequired } from "../../middleware/authenticate.js";
import { accountScope, loadMembership, requireCap } from "../../middleware/requireMembership.js";
import {
  createMarket,
  deleteMarket,
  getMarketAccounts,
  listMarkets,
  previewCsvImport,
  previewMarket,
  resolveMarketSubsidiary,
  sendMarketAccountsToMonitor,
  updateMarket,
} from "../../services/markets.js";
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

const criteriaSchema = z.object({
  offer: z.string().trim().min(1, "Offer is required"),
  website: z.string().trim().nullable().optional(),
  products: z.array(z.string().trim()).default([]),
  industries: z.array(z.string().trim()).min(1, "At least one industry is required"),
  countries: z.array(z.string().trim()).min(1, "At least one country is required"),
  sizeBands: z.array(z.string().trim()).min(1, "At least one size band is required"),
  technologies: z.array(z.string().trim()).default([]),
});

const csvRowSchema = z.object({
  accountId: z.string().trim().nullable().optional(),
  company: z.string().trim(),
  domain: z.string().trim().nullable().optional(),
  country: z.string().trim().nullable().optional(),
  industry: z.string().trim().nullable().optional(),
  sizeBand: z.string().trim().nullable().optional(),
});

const filterStateSchema = z.object({
  industries: z.array(z.string()).optional(),
  sizeBands: z.array(z.string()).optional(),
  territories: z.array(z.string()).optional(),
  growthSignals: z.array(z.string()).optional(),
  technologies: z.array(z.string()).optional(),
  incumbents: z.array(z.string()).optional(),
  fit: z.array(z.enum(["high", "partial", "low"])).optional(),
  customerStatuses: z.array(z.enum(["prospect", "customer", "blocked"])).optional(),
  activity: z.array(z.enum(["monitored", "untouched", "active_hypothesis"])).optional(),
});

/** Feature 01 — AI Market Intelligence Map routes under /v1/markets. */
export async function marketRoutes(app: FastifyInstance) {
  app.post("/v1/markets/preview", { preHandler: authenticateRequired }, async (req) => {
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        website: z.string().trim().nullable().optional(),
        offerText: z.string().trim().nullable().optional(),
        filters: criteriaSchema.partial().optional(),
      }),
      req.body ?? {},
    );

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "discover");

    return previewMarket({
      tenantId: m.tenantId,
      workspaceId: wsId,
      userId: m.userId,
      website: body.website,
      offerText: body.offerText,
      filters: body.filters,
    });
  });

  app.post("/v1/markets/import-preview", { preHandler: authenticateRequired }, async (req) => {
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        rows: z.array(csvRowSchema).max(2000),
      }),
      req.body ?? {},
    );

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "discover");

    return previewCsvImport(wsId, body.rows);
  });

  app.post("/v1/markets", { preHandler: authenticateRequired }, async (req, reply) => {
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        previewToken: z.string().trim().min(1),
        name: z.string().trim().min(1).max(160),
        reviewedCriteria: criteriaSchema,
        costCeiling: z.coerce.number().int().min(1).max(100),
        csvRows: z.array(csvRowSchema).max(2000).optional(),
        approvedSubsidiaries: z.array(csvRowSchema).max(500).optional(),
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
      routeKey: "POST /v1/markets",
      idempotencyKey,
      payload: body,
      execute: async () => {
        const created = await createMarket({
          tenantId: m.tenantId,
          workspaceId: wsId,
          userId: m.userId,
          previewToken: body.previewToken,
          name: body.name,
          reviewedCriteria: body.reviewedCriteria,
          costCeiling: body.costCeiling,
          csvRows: body.csvRows,
          approvedSubsidiaries: body.approvedSubsidiaries,
        });
        return { statusCode: 202, body: created };
      },
    });

    reply.status(outcome.statusCode);
    return outcome.body;
  });

  app.get("/v1/markets", { preHandler: authenticateRequired }, async (req) => {
    const wsId = resolveWorkspaceId(req);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return listMarkets(wsId);
  });

  app.get("/v1/markets/:id/accounts", { preHandler: authenticateRequired }, async (req) => {
    const { id } = parseField(z.object({ id: z.string().min(1) }), req.params);
    const q = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        page: z.coerce.number().int().min(1).optional(),
        pageSize: z.coerce.number().int().min(1).max(100).optional(),
        filters: z.string().optional(),
      }),
      req.query ?? {},
    );

    const wsId = resolveWorkspaceId(req, q.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");

    let filters;
    if (q.filters) {
      try {
        filters = parseField(filterStateSchema, JSON.parse(q.filters));
      } catch (err) {
        if (err && typeof err === "object" && "statusCode" in err) throw err;
        throw unprocessable("Invalid filters JSON.");
      }
    }

    return getMarketAccounts(wsId, id, {
      filters,
      page: q.page,
      pageSize: q.pageSize,
      accountScopeFilter: accountScope(m),
    });
  });

  app.patch("/v1/markets/:id", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = parseField(z.object({ id: z.string().min(1) }), req.params);
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        version: z.coerce.number().int().min(1),
        name: z.string().trim().min(1).max(160).optional(),
        filters: filterStateSchema.optional(),
        annualContractMin: z.number().int().min(0).nullable().optional(),
        annualContractMax: z.number().int().min(0).nullable().optional(),
        currency: z.string().trim().min(1).max(10).optional(),
        refreshSchedule: z.enum(["manual", "daily", "weekly"]).optional(),
      }),
      req.body ?? {},
    );

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "discover");

    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined;
    const out = await runIdempotent({
      workspaceId: wsId,
      routeKey: `PATCH /v1/markets/${id}`,
      idempotencyKey,
      payload: body,
      execute: async () => ({ statusCode: 200, body: await updateMarket(wsId, id, body) }),
    });
    reply.status(out.statusCode);
    return out.body;
  });

  app.delete("/v1/markets/:id", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = parseField(z.object({ id: z.string().min(1) }), req.params);
    const wsId = resolveWorkspaceId(req);
    const m = await loadMembership(req, wsId);
    requireCap(m, "discover");

    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined;
    const out = await runIdempotent({
      workspaceId: wsId,
      routeKey: `DELETE /v1/markets/${id}`,
      idempotencyKey,
      payload: { marketId: id },
      execute: async () => ({ statusCode: 200, body: await deleteMarket(wsId, id) }),
    });
    reply.status(out.statusCode);
    return out.body;
  });

  app.post("/v1/markets/:id/monitor", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = parseField(z.object({ id: z.string().min(1) }), req.params);
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        accountIds: z.array(z.string().min(1)).min(1),
        templateKey: z.string().trim().min(1).optional(),
      }),
      req.body ?? {},
    );

    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "discover");

    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined;
    const out = await runIdempotent({
      workspaceId: wsId,
      routeKey: `POST /v1/markets/${id}/monitor`,
      idempotencyKey,
      payload: body,
      execute: async () => ({
        statusCode: 200,
        body: await sendMarketAccountsToMonitor({
          workspaceId: wsId,
          marketId: id,
          userId: m.userId,
          accountIds: body.accountIds,
          templateKey: body.templateKey,
        }),
      }),
    });
    reply.status(out.statusCode);
    return out.body;
  });

  app.post("/v1/markets/:id/subsidiaries/:accountId/resolve", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id, accountId } = parseField(
      z.object({ id: z.string().min(1), accountId: z.string().min(1) }),
      req.params,
    );
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        decision: z.enum(["approve", "reject"]),
      }),
      req.body ?? {},
    );
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "discover");

    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined;
    const out = await runIdempotent({
      workspaceId: wsId,
      routeKey: `POST /v1/markets/${id}/subsidiaries/${accountId}/resolve`,
      idempotencyKey,
      payload: body,
      execute: async () => ({
        statusCode: 200,
        body: await resolveMarketSubsidiary({
          workspaceId: wsId,
          marketId: id,
          accountId,
          decision: body.decision,
        }),
      }),
    });
    reply.status(out.statusCode);
    return out.body;
  });
}
