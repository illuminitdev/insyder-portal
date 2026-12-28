import { boolean, index, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { tenants, workspaces } from "./identity.js";
import { accounts } from "./accounts.js";
import { contacts } from "./contacts.js";
import { predictiveOpportunities } from "./predictiveOpportunities.js";

export const committeeRoleStatuses = ["missing", "suggested", "confirmed", "out_of_scope"] as const;
export type CommitteeRoleStatus = (typeof committeeRoleStatuses)[number];

export const committeeMemberStatuses = ["suggested", "confirmed", "rejected", "archived"] as const;
export type CommitteeMemberStatus = (typeof committeeMemberStatuses)[number];

export const committeeInfluenceLevels = ["high", "medium", "low", "unknown"] as const;
export type CommitteeInfluenceLevel = (typeof committeeInfluenceLevels)[number];

export const committeeRelationshipKinds = ["reports_to", "influences", "introduction_via"] as const;
export type CommitteeRelationshipKind = (typeof committeeRelationshipKinds)[number];

export const committeeRelationshipConfidences = ["hypothesis", "confirmed"] as const;
export type CommitteeRelationshipConfidence = (typeof committeeRelationshipConfidences)[number];

export const DEFAULT_COMMITTEE_ROLES: Array<{ roleKey: string; roleLabel: string; required: boolean }> = [
  { roleKey: "economic_buyer", roleLabel: "Economic Buyer", required: true },
  { roleKey: "executive_sponsor", roleLabel: "Executive Sponsor", required: true },
  { roleKey: "decision_maker", roleLabel: "Decision-Maker", required: true },
  { roleKey: "technical_evaluator", roleLabel: "Technical Evaluator", required: true },
  { roleKey: "procurement", roleLabel: "Procurement", required: true },
  { roleKey: "risk_reviewer", roleLabel: "Risk Reviewer", required: true },
];

export const committeeRoles = pgTable(
  "committee_roles",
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
    roleKey: text("role_key").notNull(),
    roleLabel: text("role_label").notNull(),
    required: boolean("required").notNull().default(true),
    status: text("status").notNull().$type<CommitteeRoleStatus>().default("missing"),
    gapReason: text("gap_reason"),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("committee_roles_opp_key_uidx").on(t.opportunityId, t.roleKey),
    index("committee_roles_ws_idx").on(t.workspaceId, t.opportunityId),
  ],
);

export const committeeMembers = pgTable(
  "committee_members",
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
    contactId: text("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    personName: text("person_name").notNull(),
    personTitle: text("person_title"),
    roleKey: text("role_key").notNull(),
    status: text("status").notNull().$type<CommitteeMemberStatus>().default("suggested"),
    responsibilities: text("responsibilities"),
    priorities: text("priorities"),
    influence: text("influence").notNull().$type<CommitteeInfluenceLevel>().default("unknown"),
    influenceRationale: text("influence_rationale"),
    lastInteractionAt: timestamp("last_interaction_at", { withTimezone: true }),
    nextAction: text("next_action"),
    evidenceIdsJson: jsonb("evidence_ids_json").$type<string[]>().notNull().default([]),
    sourceDate: timestamp("source_date", { withTimezone: true }),
    humanLocked: boolean("human_locked").notNull().default(false),
    verifiedBy: text("verified_by"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verificationNote: text("verification_note"),
    employerChanged: boolean("employer_changed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("committee_members_opp_idx").on(t.opportunityId, t.roleKey),
    index("committee_members_contact_idx").on(t.contactId),
  ],
);

export const committeeRelationships = pgTable(
  "committee_relationships",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    opportunityId: text("opportunity_id")
      .notNull()
      .references(() => predictiveOpportunities.id, { onDelete: "cascade" }),
    fromMemberId: text("from_member_id")
      .notNull()
      .references(() => committeeMembers.id, { onDelete: "cascade" }),
    toMemberId: text("to_member_id")
      .notNull()
      .references(() => committeeMembers.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().$type<CommitteeRelationshipKind>(),
    confidence: text("confidence").notNull().$type<CommitteeRelationshipConfidence>().default("hypothesis"),
    evidenceIdsJson: jsonb("evidence_ids_json").$type<string[]>().notNull().default([]),
    note: text("note"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("committee_rel_opp_idx").on(t.opportunityId)],
);
