import { describe, expect, it } from "vitest";
import { computeMarketMapView, type MarketAccountViewRow } from "./markets.js";

function makeRow(i: number, overrides: Partial<MarketAccountViewRow> = {}): MarketAccountViewRow {
  return {
    accountId: `acc-${i}`,
    name: `Company ${i}`,
    domain: `company${i}.co.uk`,
    country: "GB",
    industry: "Manufacturing",
    sizeBand: "201-1000",
    technologies: ["Cisco"],
    growthSignal: "hiring",
    customerStatus: "prospect",
    ownerUserId: null,
    fitIndustry: true,
    fitSize: true,
    highFit: true,
    fitReasons: ["Industry matches", "Size matches"],
    incumbentName: null,
    monitored: false,
    activeHypothesis: false,
    untouched: true,
    sourceFreshness: "2026-12-22T00:00:00.000Z",
    lastEventAt: null,
    membershipStatus: "eligible",
    ...overrides,
  };
}

describe("computeMarketMapView (Feature 01 acceptance)", () => {
  it("reconciles 88 mapped + 12 unknown = 100 total and computes £2k–£4k => £200k–£400k", () => {
    const rows: MarketAccountViewRow[] = [];
    for (let i = 0; i < 100; i++) {
      rows.push(makeRow(i, { country: i < 12 ? null : "GB" }));
    }

    const res = computeMarketMapView({
      allRows: rows,
      filters: {},
      annualContractMin: 2000,
      annualContractMax: 4000,
      currency: "GBP",
      snapshotTime: "2026-12-22T00:00:00.000Z",
    });

    expect(res.total).toBe(100);
    expect(res.unknownCount).toBe(12);
    const mappedSum = res.regionalTotals.reduce((acc, r) => acc + r.count, 0);
    expect(mappedSum).toBe(88);
    expect(mappedSum + res.unknownCount).toBe(res.total);
    expect(res.annualPotential).not.toBeNull();
    expect(res.annualPotential!.eligibleAccounts).toBe(100);
    expect(res.annualPotential!.minTotal).toBe(200_000);
    expect(res.annualPotential!.maxTotal).toBe(400_000);
  });

  it("hides annual potential when contract range inputs are missing and excludes customers/blocked", () => {
    const rows = [
      makeRow(1, { customerStatus: "prospect" }),
      makeRow(2, { customerStatus: "customer" }),
      makeRow(3, { customerStatus: "blocked" }),
    ];

    const noRange = computeMarketMapView({
      allRows: rows,
      filters: {},
      annualContractMin: null,
      annualContractMax: null,
      currency: "GBP",
      snapshotTime: "2026-12-22T00:00:00.000Z",
    });
    expect(noRange.annualPotential).toBeNull();

    const withRange = computeMarketMapView({
      allRows: rows,
      filters: {},
      annualContractMin: 2000,
      annualContractMax: 4000,
      currency: "GBP",
      snapshotTime: "2026-12-22T00:00:00.000Z",
    });
    expect(withRange.annualPotential!.eligibleAccounts).toBe(1);
    expect(withRange.annualPotential!.minTotal).toBe(2000);
    expect(withRange.annualPotential!.maxTotal).toBe(4000);
  });

  it("applies OR within a filter field and AND across fields", () => {
    const rows = [
      makeRow(1, { country: "GB", highFit: true, fitIndustry: true, fitSize: true }),
      makeRow(2, { country: "DE", highFit: true, fitIndustry: true, fitSize: true }),
      makeRow(3, { country: "FR", highFit: true, fitIndustry: true, fitSize: true }),
      makeRow(4, { country: "GB", highFit: false, fitIndustry: true, fitSize: false }),
    ];

    const res = computeMarketMapView({
      allRows: rows,
      filters: { territories: ["GB", "DE"], fit: ["high"] },
      annualContractMin: null,
      annualContractMax: null,
      currency: "GBP",
      snapshotTime: "2026-12-22T00:00:00.000Z",
    });

    expect(res.rows.map((r) => r.accountId)).toEqual(["acc-1", "acc-2"]);
  });

  it("excludes customers and touched accounts from untouchedHighFit and exposes full filterOptions", () => {
    const rows = [
      makeRow(1, {
        customerStatus: "prospect",
        highFit: true,
        untouched: true,
        growthSignal: "new_facility",
        technologies: ["AWS"],
        incumbentName: "OldVendor",
      }),
      makeRow(2, {
        customerStatus: "customer",
        highFit: true,
        untouched: true,
        growthSignal: "expansion",
      }),
      makeRow(3, {
        customerStatus: "prospect",
        highFit: true,
        untouched: false,
      }),
    ];

    const res = computeMarketMapView({
      allRows: rows,
      filters: {},
      annualContractMin: null,
      annualContractMax: null,
      currency: "GBP",
      snapshotTime: "2026-12-22T00:00:00.000Z",
    });

    expect(res.coverage.highFit).toBe(3);
    expect(res.coverage.untouchedHighFit).toBe(1);
    expect(res.filterOptions.growthSignals).toEqual(["expansion", "hiring", "new_facility"]);
    expect(res.filterOptions.technologies).toEqual(["AWS", "Cisco"]);
    expect(res.filterOptions.incumbents).toEqual(["OldVendor"]);
  });

  it("applies saved segment filters dynamically when current account data changes", () => {
    const savedFilters = { industries: ["Manufacturing"], fit: ["high" as const] };
    const initial = computeMarketMapView({
      allRows: [makeRow(1, { industry: "Manufacturing", highFit: true })],
      filters: savedFilters,
      annualContractMin: null,
      annualContractMax: null,
      currency: "GBP",
      snapshotTime: "2026-12-22T00:00:00.000Z",
    });
    expect(initial.total).toBe(1);

    const reopened = computeMarketMapView({
      allRows: [
        makeRow(1, { industry: "Manufacturing", highFit: true }),
        makeRow(2, { industry: "Manufacturing", highFit: true }),
        makeRow(3, { industry: "Retail", highFit: true }),
      ],
      filters: savedFilters,
      annualContractMin: null,
      annualContractMax: null,
      currency: "GBP",
      snapshotTime: "2026-12-23T00:00:00.000Z",
    });
    expect(reopened.rows.map((r) => r.accountId)).toEqual(["acc-1", "acc-2"]);
  });
});
