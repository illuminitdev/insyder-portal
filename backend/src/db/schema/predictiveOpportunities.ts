import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { accounts } from "./accounts.js";
import { tenants, workspaces } from "./identity.js";
import { evidence } from "./research.js";

export const predictiveStages = [
  "open",
  "accepted",
  "dismissed",
  "stale",
  "research_requested",
] as const;
export type PredictiveStage = (typeof predictiveStages)[number];

export const predictiveScoreBands = ["high", "standard", "low"] as const;
export type PredictiveScoreBand = (typeof predictiveScoreBands)[number];

export type PredictiveFactorBreakdown = {
  fit: number;
  evidence: number;
  recency: number;
  source: number;
};

/**
 * Predictive Opportunity Engine (Feature 02):
 * One open project per (workspace, account, offer, playbook) across overlapping markets.
 * Kept separate from the 1-per-account CRM `opportunities` table.
 */
export const predictiveOpportunities = pgTable(
  "predictive_opportunities",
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
    offerId: text("offer_id").notNull().default("default"),
    playbookId: text("playbook_id").notNull().default("default"),
    marketId: text("market_id"),
    stage: text("stage").notNull().$type<PredictiveStage>().default("open"),
    score: integer("score").notNull().default(0),
    scoreBand: text("score_band").notNull().$type<PredictiveScoreBand>().default("low"),
    factorBreakdown: jsonb("factor_breakdown").$type<PredictiveFactorBreakdown>().notNull(),
    ruleVersion: text("rule_version").notNull().default("v1"),
    asOfTime: timestamp("as_of_time", { withTimezone: true }).notNull().defaultNow(),
    latestEventAt: timestamp("latest_event_at", { withTimezone: true }).notNull(),
    rationale: text("rationale").notNull(),
    unknownsJson: jsonb("unknowns_json").$type<string[]>().notNull().default([]),
    contraryEvidenceJson: jsonb("contrary_evidence_json").$type<string[]>().notNull().default([]),
    nextStep: text("next_step"),
    ownerId: text("owner_id"),
    estimateAmount: integer("estimate_amount"),
    estimateCurrency: text("estimate_currency"),
    estimateBasis: text("estimate_basis"),
    /** estimate | confirmed */
    estimateLabel: text("estimate_label"),
    buyingWindow: text("buying_window"),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    dismissReason: text("dismiss_reason"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pred_opp_ws_acc_offer_pb_uidx").on(
      t.workspaceId,
      t.accountId,
      t.offerId,
      t.playbookId,
    ),
    index("pred_opp_ws_score_idx").on(t.workspaceId, t.score, t.latestEventAt),
  ],
);

export const predictiveOpportunityEvidence = pgTable(
  "predictive_opportunity_evidence",
  {
    id: text("id").primaryKey(),
    predictiveOpportunityId: text("predictive_opportunity_id")
      .notNull()
      .references(() => predictiveOpportunities.id, { onDelete: "cascade" }),
    evidenceId: text("evidence_id")
      .notNull()
      .references(() => evidence.id, { onDelete: "cascade" }),
    /** primary | supporting | additional | contrary */
    role: text("role").notNull().default("supporting"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pred_opp_ev_uidx").on(t.predictiveOpportunityId, t.evidenceId),
  ],
);

export const predictiveOpportunityRevisions = pgTable(
  "predictive_opportunity_revisions",
  {
    id: text("id").primaryKey(),
    predictiveOpportunityId: text("predictive_opportunity_id")
      .notNull()
      .references(() => predictiveOpportunities.id, { onDelete: "cascade" }),
    score: integer("score").notNull(),
    factorBreakdown: jsonb("factor_breakdown").$type<PredictiveFactorBreakdown>().notNull(),
    evidenceIds: text("evidence_ids").array().notNull().default([]),
    ruleVersion: text("rule_version").notNull().default("v1"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("pred_opp_rev_opp_idx").on(t.predictiveOpportunityId)],
);

export const predictiveOpportunityActivities = pgTable(
  "predictive_opportunity_activities",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    predictiveOpportunityId: text("predictive_opportunity_id")
      .notNull()
      .references(() => predictiveOpportunities.id, { onDelete: "cascade" }),
    /** meeting | buyer_confirmation | won | lost | review_decision */
    kind: text("kind").notNull(),
    note: text("note"),
    actorId: text("actor_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("pred_opp_act_opp_idx").on(t.predictiveOpportunityId)],
);
