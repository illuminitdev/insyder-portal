import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  supplierDateConfidences,
  supplierDateTypes,
  supplierEvidenceTypes,
  supplierStatuses,
} from "../../db/schema/index.js";
import { authenticateRequired } from "../../middleware/authenticate.js";
import { loadMembership, requireCap } from "../../middleware/requireMembership.js";
import {
  acknowledgeSupplierReminder,
  addSupplierAccountToMarket,
  createCompetitor,
  createSupplierEvent,
  deleteCompetitor,
  deleteSupplierAccountGroup,
  deleteSupplierEvent,
  deliverDueSupplierReminders,
  discoverSupplierSignalsWithExa,
  listCompetitors,
  listSupplierEvents,
  supplierMentionKinds,
  updateCompetitor,
  updateSupplierEvent,
} from "../../services/competitors.js";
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

/** Feature 05 — Competitor Displacement Intelligence routes. */
export async function competitorRoutes(app: FastifyInstance) {
  app.get("/v1/competitors", { preHandler: authenticateRequired }, async (req) => {
    const wsId = resolveWorkspaceId(req);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return listCompetitors(wsId);
  });

  app.post("/v1/competitors", { preHandler: authenticateRequired }, async (req, reply) => {
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        name: z.string().trim().min(1).max(160),
        aliases: z.array(z.string().trim().min(1).max(160)).optional(),
        products: z.array(z.string().trim().min(1).max(160)).optional(),
        relatedOffers: z.array(z.string().trim().min(1).max(160)).optional(),
      }),
      req.body ?? {},
    );
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "qualify");
    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined;
    const out = await runIdempotent({
      workspaceId: wsId,
      routeKey: "POST /v1/competitors",
      idempotencyKey,
      payload: body,
      execute: async () => ({ statusCode: 201, body: await createCompetitor(wsId, body, m.userId) }),
    });
    return reply.status(out.statusCode).send(out.body);
  });

  app.patch("/v1/competitors/:id", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = z
      .object({
        workspaceId: z.string().trim().optional(),
        name: z.string().trim().min(1).max(160).optional(),
        addAlias: z.string().trim().min(1).max(160).optional(),
        products: z.array(z.string().trim().min(1).max(160)).optional(),
        relatedOffers: z.array(z.string().trim().min(1).max(160)).optional(),
      })
      .parse(req.body ?? {});
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return updateCompetitor(wsId, id, body);
  });

  app.get("/v1/supplier-events", { preHandler: authenticateRequired }, async (req) => {
    const q = z
      .object({
        workspaceId: z.string().trim().optional(),
        competitorId: z.string().trim().optional(),
        product: z.string().trim().optional(),
        geography: z.string().trim().optional(),
        ownerId: z.string().trim().optional(),
        status: z.enum(supplierStatuses).optional(),
        dateConfidence: z.enum(supplierDateConfidences).optional(),
        windowDays: z.coerce.number().int().positive().max(365).optional(),
      })
      .parse(req.query ?? {});
    const wsId = resolveWorkspaceId(req, q.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return listSupplierEvents(wsId, q);
  });

  app.post("/v1/supplier-events", { preHandler: authenticateRequired }, async (req, reply) => {
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        accountId: z.string().trim().min(1),
        competitorId: z.string().trim().min(1),
        product: z.string().trim().max(160).nullable().optional(),
        status: z.enum(supplierStatuses).optional(),
        evidenceType: z.enum(supplierEvidenceTypes).optional(),
        dateType: z.enum(supplierDateTypes).optional(),
        effectiveDate: z.string().trim().nullable().optional(),
        dateConfidence: z.enum(supplierDateConfidences).optional(),
        extensionClause: z.string().trim().max(400).nullable().optional(),
        sourceUrl: z.string().trim().max(500).nullable().optional(),
        sourcePublisher: z.string().trim().max(200).nullable().optional(),
        sourceExcerpt: z.string().trim().max(600).nullable().optional(),
        mentionKind: z.enum(supplierMentionKinds).nullable().optional(),
        idempotencyKey: z.string().trim().max(160).nullable().optional(),
      }),
      req.body ?? {},
    );
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "qualify");
    const idempotencyKey =
      (typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined) ??
      body.idempotencyKey ??
      undefined;
    const out = await runIdempotent({
      workspaceId: wsId,
      routeKey: "POST /v1/supplier-events",
      idempotencyKey,
      payload: body,
      execute: async () => ({ statusCode: 201, body: await createSupplierEvent(wsId, body, m.userId) }),
    });
    return reply.status(out.statusCode).send(out.body);
  });

  app.patch("/v1/supplier-events/:id", { preHandler: authenticateRequired }, async (req, reply) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = parseField(
      z.object({
        workspaceId: z.string().trim().optional(),
        version: z.number().int().positive().optional(),
        status: z.enum(supplierStatuses).optional(),
        evidenceType: z.enum(supplierEvidenceTypes).optional(),
        dateType: z.enum(supplierDateTypes).optional(),
        effectiveDate: z.string().trim().nullable().optional(),
        dateConfidence: z.enum(supplierDateConfidences).optional(),
        extensionClause: z.string().trim().max(400).nullable().optional(),
        mentionKind: z.enum(supplierMentionKinds).nullable().optional(),
        rejectionReason: z.string().trim().max(400).nullable().optional(),
        replacementNotice: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "qualify");
    const idempotencyKey =
      typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined;
    const out = await runIdempotent({
      workspaceId: wsId,
      routeKey: `PATCH /v1/supplier-events/${id}`,
      idempotencyKey,
      payload: body,
      execute: async () => ({ statusCode: 200, body: await updateSupplierEvent(wsId, id, body) }),
    });
    return reply.status(out.statusCode).send(out.body);
  });

  app.post("/v1/supplier-events/discover", { preHandler: authenticateRequired }, async (req) => {
    const body = z
      .object({
        workspaceId: z.string().trim().optional(),
        competitorId: z.string().trim().min(1),
        accountId: z.string().trim().min(1),
      })
      .parse(req.body ?? {});
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return discoverSupplierSignalsWithExa(wsId, body, m.userId);
  });

  app.post("/v1/supplier-events/:id/add-to-segment", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = z
      .object({
        workspaceId: z.string().trim().optional(),
        marketId: z.string().trim().min(1),
      })
      .parse(req.body ?? {});
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return addSupplierAccountToMarket(wsId, id, body.marketId);
  });

  app.delete("/v1/competitors/:id", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const wsId = resolveWorkspaceId(req);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return deleteCompetitor(wsId, id);
  });

  app.delete("/v1/supplier-events/:id", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const wsId = resolveWorkspaceId(req);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return deleteSupplierEvent(wsId, id);
  });

  app.delete("/v1/supplier-events", { preHandler: authenticateRequired }, async (req) => {
    const q = z
      .object({
        workspaceId: z.string().trim().optional(),
        competitorId: z.string().trim().min(1),
        accountId: z.string().trim().min(1),
      })
      .parse(req.query ?? {});
    const wsId = resolveWorkspaceId(req, q.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return deleteSupplierAccountGroup(wsId, q.competitorId, q.accountId);
  });

  app.post("/v1/supplier-reminders/:id/acknowledge", { preHandler: authenticateRequired }, async (req) => {
    const { id } = z.object({ id: z.string().trim().min(1) }).parse(req.params);
    const body = parseField(z.object({ workspaceId: z.string().trim().optional() }), req.body ?? {});
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return acknowledgeSupplierReminder(wsId, id);
  });

  app.post("/v1/supplier-reminders/deliver", { preHandler: authenticateRequired }, async (req) => {
    const body = parseField(z.object({ workspaceId: z.string().trim().optional() }), req.body ?? {});
    const wsId = resolveWorkspaceId(req, body.workspaceId);
    const m = await loadMembership(req, wsId);
    requireCap(m, "view_accounts");
    return deliverDueSupplierReminders(new Date(), { workspaceId: wsId, force: true });
  });
}
