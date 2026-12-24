import { describe, expect, it } from "vitest";
import {
  canTriggerReminder,
  dedupeSupplierEventsByAccount,
  isWithinWindow,
  shouldInferReplacementOpportunity,
} from "./competitors.js";

describe("Feature 05: Competitor Displacement Intelligence", () => {
  it("verified end date 75 days away appears in 90-day view and triggers reminder, while estimated/unknown dates never trigger reminders", () => {
    const now = new Date("2026-12-24T00:00:00.000Z");
    const in75Days = new Date(now.getTime() + 75 * 86_400_000);

    expect(isWithinWindow(in75Days, 30, now)).toBe(false);
    expect(isWithinWindow(in75Days, 90, now)).toBe(true);
    expect(isWithinWindow(in75Days, 180, now)).toBe(true);

    expect(
      canTriggerReminder({
        status: "confirmed_use",
        dateConfidence: "verified",
        effectiveDate: in75Days,
      }),
    ).toBe(true);

    expect(
      canTriggerReminder({
        status: "confirmed_use",
        dateConfidence: "estimated",
        effectiveDate: in75Days,
      }),
    ).toBe(false);

    expect(
      canTriggerReminder({
        status: "historical_use",
        dateConfidence: "verified",
        effectiveDate: in75Days,
      }),
    ).toBe(false);
  });

  it("deduplicates two aliases/records matching one contract/account into 1 distinct account row", () => {
    const t1 = new Date("2026-12-20T00:00:00.000Z");
    const t2 = new Date("2026-12-22T00:00:00.000Z");
    const grouped = dedupeSupplierEventsByAccount([
      { id: "sup-1", accountId: "acc-1", competitorId: "cmp-1", updatedAt: t1 },
      { id: "sup-2", accountId: "acc-1", competitorId: "cmp-1", updatedAt: t2 },
    ]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.primary.id).toBe("sup-2");
    expect(grouped[0]!.evidence).toHaveLength(2);
  });

  it("single competitor mention produces no replacement project; requires >= 2 distinct corroborated sources", () => {
    expect(
      shouldInferReplacementOpportunity([
        { status: "possible_use", evidenceType: "supplier_mention", sourceUrl: "https://example.com/1" },
      ]),
    ).toBe(false);

    expect(
      shouldInferReplacementOpportunity([
        { status: "confirmed_use", evidenceType: "contract_award", sourceUrl: "https://example.com/contract" },
        { status: "possible_use", evidenceType: "migration_vacancy", sourceUrl: "https://example.com/job" },
      ]),
    ).toBe(true);
  });
});
