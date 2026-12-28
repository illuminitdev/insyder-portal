import { index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { tenants, workspaces } from "./identity.js";
import { evidence } from "./research.js";

/** What to sell on a signal; the product and angle are null when nothing we sell fits it */
export type SignalOpportunity = {
  productName: string | null;
  productDescription: string | null;
  angle: string | null;
  /** AI matching only: why this product fits, or why none does */
  reason?: string | null;
};

/**
 * AI product match per signal, kept so a signal is only sent to the AI once. `inputHash` covers
 * everything the match was based on (signal, company, our products): when it differs, match again.
 */
export const signalOpportunities = pgTable(
  "signal_opportunities",
  {
    evidenceId: text("evidence_id")
      .primaryKey()
      .references(() => evidence.id, { onDelete: "cascade" }),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    inputHash: text("input_hash").notNull(),
    resultJson: jsonb("result_json").$type<SignalOpportunity>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("signal_opportunities_ws_idx").on(t.workspaceId)],
);
