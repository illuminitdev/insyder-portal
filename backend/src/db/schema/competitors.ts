import { integer, jsonb, pgTable, text, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";
import { accounts } from "./accounts.js";
import { tenants, workspaces } from "./identity.js";

export const supplierStatuses = [
  "confirmed_use",
  "possible_use",
  "historical_use",
  "rejected",
] as const;
export type SupplierStatus = (typeof supplierStatuses)[number];

export const supplierEvidenceTypes = [
  "contract_award",
  "migration_vacancy",
  "supplier_mention",
  "replacement_notice",
] as const;
export type SupplierEvidenceType = (typeof supplierEvidenceTypes)[number];

export const supplierDateTypes = ["end_date", "confirmed_renewal", "unknown"] as const;
export type SupplierDateType = (typeof supplierDateTypes)[number];

export const supplierDateConfidences = ["verified", "estimated", "disputed", "unknown"] as const;
export type SupplierDateConfidence = (typeof supplierDateConfidences)[number];

export const supplierReminderStatuses = ["scheduled", "sent", "cancelled"] as const;
export type SupplierReminderStatus = (typeof supplierReminderStatuses)[number];

export const competitors = pgTable(
  "competitors",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    name: text("name").notNull(),
    productsJson: jsonb("products_json").$type<string[]>().notNull().default([]),
    relatedOffersJson: jsonb("related_offers_json").$type<string[]>().notNull().default([]),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("competitors_ws_idx").on(t.workspaceId, t.name)],
);

export const competitorAliases = pgTable(
  "competitor_aliases",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    competitorId: text("competitor_id")
      .notNull()
      .references(() => competitors.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
    normalizedAlias: text("normalized_alias").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("competitor_aliases_ws_norm_uidx").on(t.workspaceId, t.normalizedAlias),
    index("competitor_aliases_comp_idx").on(t.competitorId),
  ],
);

export const supplierRecords = pgTable(
  "supplier_records",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    competitorId: text("competitor_id")
      .notNull()
      .references(() => competitors.id, { onDelete: "cascade" }),
    product: text("product"),
    status: text("status").$type<SupplierStatus>().notNull().default("possible_use"),
    evidenceType: text("evidence_type").$type<SupplierEvidenceType>().notNull().default("supplier_mention"),
    dateType: text("date_type").$type<SupplierDateType>().notNull().default("unknown"),
    effectiveDate: timestamp("effective_date", { withTimezone: true }),
    dateConfidence: text("date_confidence").$type<SupplierDateConfidence>().notNull().default("unknown"),
    extensionClause: text("extension_clause"),
    sourceUrl: text("source_url"),
    sourcePublisher: text("source_publisher"),
    sourceExcerpt: text("source_excerpt"),
    mentionKind: text("mention_kind"), // customer_reference | comparison | reseller | news
    rejectionReason: text("rejection_reason"),
    idempotencyKey: text("idempotency_key"),
    version: integer("version").notNull().default(1),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("supplier_records_ws_comp_idx").on(t.workspaceId, t.competitorId, t.accountId),
    index("supplier_records_ws_date_idx").on(t.workspaceId, t.effectiveDate),
    uniqueIndex("supplier_records_ws_idem_uidx").on(t.workspaceId, t.idempotencyKey),
  ],
);

export const supplierReminders = pgTable(
  "supplier_reminders",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    supplierRecordId: text("supplier_record_id")
      .notNull()
      .references(() => supplierRecords.id, { onDelete: "cascade" }),
    recordVersion: integer("record_version").notNull(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    competitorId: text("competitor_id")
      .notNull()
      .references(() => competitors.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    leadDays: integer("lead_days").notNull(),
    remindAt: timestamp("remind_at", { withTimezone: true }).notNull(),
    status: text("status").$type<SupplierReminderStatus>().notNull().default("scheduled"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("supplier_reminders_ws_idem_uidx").on(t.workspaceId, t.idempotencyKey),
    index("supplier_reminders_record_idx").on(t.supplierRecordId, t.status),
  ],
);
