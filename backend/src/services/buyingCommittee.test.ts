import { describe, expect, it } from "vitest";
import { DEFAULT_COMMITTEE_ROLES } from "../db/schema/index.js";
import {
  computeCommitteeCoverage,
  detectCommitteeConflicts,
  filterNewCommitteeSuggestions,
  filterSuppressedContacts,
  wouldCreateReportingCycle,
} from "./buyingCommittee.js";

describe("Feature 04 — Buying Committee Intelligence", () => {
  it("computes 2/6 confirmed when 1 person is confirmed in 2 roles + 1 suggested buyer, and 2/5 after out_of_scope", () => {
    const roles = DEFAULT_COMMITTEE_ROLES.map((r) => ({
      roleKey: r.roleKey,
      required: r.required,
      status: "missing" as const,
    }));

    const members = [
      { roleKey: "economic_buyer", status: "confirmed" as const },
      { roleKey: "decision_maker", status: "confirmed" as const },
      { roleKey: "technical_evaluator", status: "suggested" as const },
    ];

    const cov1 = computeCommitteeCoverage(roles, members);
    expect(cov1.confirmed).toBe(2);
    expect(cov1.totalRequired).toBe(6);
    expect(cov1.display).toBe("2/6 confirmed");

    // Mark 1 unfilled role (risk_reviewer) out_of_scope -> 2/5 confirmed
    const updatedRoles = roles.map((r) =>
      r.roleKey === "risk_reviewer" ? { ...r, status: "out_of_scope" as const } : r,
    );
    const cov2 = computeCommitteeCoverage(updatedRoles, members);
    expect(cov2.confirmed).toBe(2);
    expect(cov2.totalRequired).toBe(5);
    expect(cov2.display).toBe("2/5 confirmed");

    // Empty denominator -> "-"
    const emptyCov = computeCommitteeCoverage(
      roles.map((r) => ({ ...r, status: "out_of_scope" as const })),
      members,
    );
    expect(emptyCov.ratio).toBeNull();
    expect(emptyCov.display).toBe("-");
  });

  it("rejects circular reports_to edges", () => {
    const existing = [
      { fromMemberId: "m1", toMemberId: "m2", kind: "reports_to" as const },
      { fromMemberId: "m2", toMemberId: "m3", kind: "reports_to" as const },
    ];

    expect(
      wouldCreateReportingCycle(existing, { fromMemberId: "m3", toMemberId: "m1", kind: "reports_to" }),
    ).toBe(true);
    expect(
      wouldCreateReportingCycle(existing, { fromMemberId: "m1", toMemberId: "m1", kind: "reports_to" }),
    ).toBe(true);
    expect(
      wouldCreateReportingCycle(existing, { fromMemberId: "m4", toMemberId: "m1", kind: "reports_to" }),
    ).toBe(false);
    // Mutual influence is allowed
    expect(
      wouldCreateReportingCycle(existing, { fromMemberId: "m3", toMemberId: "m1", kind: "influences" }),
    ).toBe(false);
  });

  it("never restores rejected or human-locked suggestions and excludes suppressed contacts", () => {
    const kept = filterNewCommitteeSuggestions(
      [
        {
          contactId: "cnt_1",
          personName: "Alice",
          roleKey: "economic_buyer",
          status: "rejected",
          humanLocked: true,
        },
      ],
      [
        { contactId: "cnt_1", personName: "Alice", roleKey: "economic_buyer" },
        { contactId: "cnt_2", personName: "Bob", roleKey: "technical_evaluator" },
      ],
    );
    expect(kept).toHaveLength(1);
    expect(kept[0]!.personName).toBe("Bob");

    const { allowed, excludedCount } = filterSuppressedContacts(
      [
        { id: "c1", email: "optout@acme.com" },
        { id: "c2", email: "ok@goodcorp.com" },
      ],
      [{ addressOrDomain: "acme.com", expiresAt: null }],
    );
    expect(excludedCount).toBe(1);
    expect(allowed.map((c) => c.id)).toEqual(["c2"]);
  });

  it("flags conflicting stakeholder evidence for single-seat roles and rejected contacts", () => {
    const conflicts = detectCommitteeConflicts(
      [{ roleKey: "economic_buyer", roleLabel: "Economic Buyer" }],
      [
        {
          id: "m1",
          contactId: "c1",
          personName: "Alice CFO",
          roleKey: "economic_buyer",
          status: "confirmed",
          influence: "high",
        },
        {
          id: "m2",
          contactId: "c2",
          personName: "Bob VP Finance",
          roleKey: "economic_buyer",
          status: "confirmed",
          influence: "medium",
        },
      ],
      [],
    );
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.roleKey).toBe("economic_buyer");
  });
});
