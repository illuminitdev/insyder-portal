import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { tenants, workspaces } from "./identity.js";
import { accounts } from "./accounts.js";
import { predictiveOpportunities } from "./predictiveOpportunities.js";

export const opportunityPlanStatuses = ["draft", "approved", "stale"] as const;
export type OpportunityPlanStatus = (typeof opportunityPlanStatuses)[number];

export type PlanClaim = {
  text: string;
  evidenceIds: string[];
};

export type PlanMissingRole = {
  role: string;
  verificationTask: string;
};

export type Plan30DayAction = {
  actionKey: string;
  day: 1 | 7 | 14 | 30;
  title: string;
  ownerId: string | null;
  dueAt: string; // ISO date
  objective: string;
  completionCondition: string;
  approvedTaskId?: string | null;
};

export type OpportunityPlanSections = {
  whyNow: {
    summary: string;
    contraryEvidence: string[];
    claims: PlanClaim[];
  };
  whoToApproach: {
    recommendedRole: string;
    rationale: string;
    contactId: string | null;
    contactName: string | null;
    missingRoles: PlanMissingRole[];
    claims: PlanClaim[];
  };
  whatToOffer: {
    productName: string;
    likelyObjection: string;
    response: string;
    collateralCited: string[];
    caseStudies: string[];
    claims: PlanClaim[];
  };
  conversation: {
    opening: string;
    discoveryQuestions: string[];
    nextStep: string;
    budgetStatus: "unknown" | "sourced";
    timingStatus: "unknown" | "sourced";
  };
  plan30Day: Plan30DayAction[];
};

export type PlanSourceSnapshot = {
  evidenceIds: string[];
  contactIds: string[];
  offerVersion: number;
  committeeFingerprint?: string;
  supplierFingerprint?: string;
  capturedAt: string;
};

export const opportunityPlans = pgTable(
  "opportunity_plans",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    opportunityId: text("opportunity_id")
      .notNull()
      .references(() => predictiveOpportunities.id, { onDelete: "cascade" }),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    status: text("status").notNull().$type<OpportunityPlanStatus>().default("draft"),
    currentRevisionId: text("current_revision_id"),
    version: integer("version").notNull().default(1),
    staleReasonsJson: jsonb("stale_reasons_json").$type<string[]>().notNull().default([]),
    sourceSnapshotJson: jsonb("source_snapshot_json").$type<PlanSourceSnapshot>().notNull(),
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("opp_plans_opp_uidx").on(t.opportunityId),
    index("opp_plans_ws_idx").on(t.workspaceId, t.status),
  ],
);

export const opportunityPlanRevisions = pgTable(
  "opportunity_plan_revisions",
  {
    id: text("id").primaryKey(),
    planId: text("plan_id")
      .notNull()
      .references(() => opportunityPlans.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    unitCost: integer("unit_cost").notNull().default(0),
    sectionsJson: jsonb("sections_json").$type<OpportunityPlanSections>().notNull(),
    userEdited: boolean("user_edited").notNull().default(false),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("opp_plan_rev_plan_idx").on(t.planId, t.revisionNumber)],
);
