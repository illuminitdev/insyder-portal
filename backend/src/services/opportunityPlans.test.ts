import { describe, expect, it } from "vitest";
import {
  buildDeterministicPlanSections,
  computePlanStaleness,
  computeStaleSections,
  validatePlanClaimEvidenceIds,
} from "./opportunityPlans.js";

describe("Feature 03 — AI Sales Strategist", () => {
  it("generates a complete 30-day draft with role & discovery task when contacts are missing", () => {
    const sections = buildDeterministicPlanSections({
      accountName: "Acme Manufacturing",
      rationale: "New facility expansion and network engineering hiring.",
      contraryEvidence: [],
      buyingWindow: null,
      evidenceRows: [
        {
          id: "ev_1",
          excerpt: "Opening a new 80,000 sq ft facility in Manchester.",
          title: "Expansion press release",
          eventType: "facility_expansion",
        },
      ],
      contactsRows: [],
      roleHypothesesRows: [{ roleTitle: "VP Infrastructure", rationale: "Owns network rollout" }],
      offer: {
        offering: "Managed Enterprise Network Upgrade",
        offerItems: [{ name: "Zero-Downtime SD-WAN", proofPoints: ["SOC 2", "99.99% SLA"] }],
        buyerRoles: ["Economic Buyer", "Technical Evaluator"],
      },
      ownerId: "usr_1",
      now: new Date("2026-12-24T00:00:00.000Z"),
    });

    expect(sections.whoToApproach.contactId).toBeNull();
    expect(sections.whoToApproach.contactName).toBeNull();
    expect(sections.whoToApproach.recommendedRole).toBe("VP Infrastructure");
    expect(sections.whoToApproach.missingRoles.length).toBeGreaterThan(0);
    expect(sections.conversation.budgetStatus).toBe("unknown");
    expect(sections.whatToOffer.caseStudies).toEqual([]);
    expect(sections.plan30Day.map((a) => a.day)).toEqual([1, 7, 14, 30]);
    expect(sections.plan30Day[0]!.title.toLowerCase()).toContain("research");
  });

  it("blocks approval when a plan cites a fabricated or withdrawn evidenceId", () => {
    const sections = buildDeterministicPlanSections({
      accountName: "Acme",
      rationale: "Expansion",
      contraryEvidence: [],
      buyingWindow: null,
      evidenceRows: [{ id: "ev_real", excerpt: "Real signal", title: "Press", eventType: "expansion" }],
      contactsRows: [],
      roleHypothesesRows: [],
      offer: { offering: "Network", offerItems: [], buyerRoles: [] },
      ownerId: "usr_1",
    });

    const ok = validatePlanClaimEvidenceIds(sections, new Set(["ev_real"]));
    expect(ok.valid).toBe(true);

    sections.whyNow.claims.push({ text: "Fabricated claim", evidenceIds: ["ev_fake_999"] });
    const bad = validatePlanClaimEvidenceIds(sections, new Set(["ev_real"]));
    expect(bad.valid).toBe(false);
    expect(bad.invalidIds).toContain("ev_fake_999");
  });

  it("marks plan stale when a cited source is withdrawn or new evidence arrives", () => {
    const reasons = computePlanStaleness({
      snapshot: {
        evidenceIds: ["ev_1", "ev_2"],
        contactIds: ["cnt_1"],
        offerVersion: 1,
        capturedAt: "2026-12-23T00:00:00.000Z",
      },
      citedEvidenceIds: ["ev_1"],
      activeEvidenceIds: new Set(["ev_2", "ev_3"]),
      currentContactIds: new Set(["cnt_1"]),
      currentOfferVersion: 1,
    });

    expect(reasons.some((r) => r.includes("ev_1"))).toBe(true);
    expect(reasons.some((r) => r.includes("new active evidence"))).toBe(true);
  });

  it("identifies specific stale sections when a cited source is withdrawn", () => {
    const sections = buildDeterministicPlanSections({
      accountName: "Acme Manufacturing",
      rationale: "Expansion",
      contraryEvidence: [],
      buyingWindow: null,
      evidenceRows: [{ id: "ev_1", excerpt: "New plant", title: "Plant", eventType: "new_facility" }],
      contactsRows: [],
      roleHypothesesRows: [],
      offer: { offering: "SD-WAN", offerItems: [], buyerRoles: [] },
      ownerId: "usr_1",
    });
    const staleSections = computeStaleSections({
      sections,
      activeEvidenceIds: new Set(["ev_other"]),
      staleReasons: ["Cited source(s) withdrawn or stale: ev_1"],
    });
    expect(staleSections).toContain("whyNow");
    expect(staleSections).toContain("whoToApproach");
    expect(staleSections).not.toContain("whatToOffer");
  });
});
