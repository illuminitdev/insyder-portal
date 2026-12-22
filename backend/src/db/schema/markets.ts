import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { accounts } from "./accounts.js";
import { tenants, workspaces } from "./identity.js";

/** Generic idempotency store for mutating /v1 endpoints (Shared Contract §8). */
export const idempotencyRecords = pgTable(
  "idempotency_records",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    routeKey: text("route_key").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    statusCode: integer("status_code").notNull(),
    responseJson: jsonb("response_json").$type<unknown>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("idempotency_ws_route_key_uidx").on(t.workspaceId, t.routeKey, t.idempotencyKey),
  ],
);

export type MarketCriteria = {
  offer: string;
  website?: string | null;
  products: string[];
  industries: string[];
  countries: string[];
  sizeBands: string[];
  technologies: string[];
};

export type MarketFilterState = {
  industries?: string[];
  sizeBands?: string[];
  territories?: string[];
  growthSignals?: string[];
  technologies?: string[];
  incumbents?: string[];
  fit?: ("high" | "partial" | "low")[];
  customerStatuses?: ("prospect" | "customer" | "blocked")[];
  activity?: ("monitored" | "untouched" | "active_hypothesis")[];
};

/** Short-lived preview token returned by POST /v1/markets/preview. */
export const marketPreviews = pgTable(
  "market_previews",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    offerText: text("offer_text").notNull(),
    website: text("website"),
    criteriaJson: jsonb("criteria_json").$type<MarketCriteria>().notNull(),
    estimatedUnits: integer("estimated_units").notNull().default(1),
    createdBy: text("created_by").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("market_previews_ws_idx").on(t.workspaceId)],
);

/** Saved AI Market Intelligence Maps / dynamic segments (Feature 01). */
export const markets = pgTable(
  "markets",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    offerId: text("offer_id"),
    name: text("name").notNull(),
    website: text("website"),
    offerText: text("offer_text").notNull(),
    reviewedCriteriaJson: jsonb("reviewed_criteria_json").$type<MarketCriteria>().notNull(),
    filtersJson: jsonb("filters_json").$type<MarketFilterState>().notNull().default({}),
    annualContractMin: integer("annual_contract_min"),
    annualContractMax: integer("annual_contract_max"),
    currency: text("currency").notNull().default("GBP"),
    version: integer("version").notNull().default(1),
    ownerId: text("owner_id").notNull(),
    refreshSchedule: text("refresh_schedule").notNull().default("manual"),
    unitCap: integer("unit_cap").notNull().default(10),
    lastJobId: text("last_job_id"),
    lastSnapshotAt: timestamp("last_snapshot_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("markets_ws_idx").on(t.workspaceId)],
);

export const marketAccountStatuses = [
  "eligible",
  "duplicate",
  "excluded",
  "pending_review",
] as const;
export type MarketAccountStatus = (typeof marketAccountStatuses)[number];

/** Canonical account membership in a Market Map (unique market + account pair). */
export const marketAccounts = pgTable(
  "market_accounts",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    marketId: text("market_id")
      .notNull()
      .references(() => markets.id, { onDelete: "cascade" }),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    fitIndustry: boolean("fit_industry").notNull().default(false),
    fitSize: boolean("fit_size").notNull().default(false),
    fitReasonsJson: jsonb("fit_reasons_json").$type<string[]>().notNull().default([]),
    incumbentName: text("incumbent_name"),
    isAmbiguousSubsidiary: boolean("is_ambiguous_subsidiary").notNull().default(false),
    status: text("status").notNull().$type<MarketAccountStatus>().default("eligible"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("market_accounts_market_account_uidx").on(t.marketId, t.accountId),
    index("market_accounts_ws_idx").on(t.workspaceId, t.marketId),
  ],
);
