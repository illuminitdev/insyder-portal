import { describe, expect, it } from "vitest";
import { computeMarketMapView } from "../services/markets.js";
import { scorePredictiveOpportunity } from "../services/predictiveOpportunities.js";
import {
  buildDeterministicPlanSections,
  computePlanStaleness,
  validatePlanClaimEvidenceIds,
} from "../services/opportunityPlans.js";
import {
  computeCommitteeCoverage,
  filterNewCommitteeSuggestions,
  wouldCreateReportingCycle,
} from "../services/buyingCommittee.js";
import {
  canTriggerReminder,
  dedupeSupplierEventsByAccount,
  isWithinWindow,
  shouldInferReplacementOpportunity,
} from "../services/competitors.js";
import { DEFAULT_COMMITTEE_ROLES } from "../db/schema/buyingCommittee.js";

describe("Section 09 — Release 1 Integrated E2E Scenario (01 -> 05)", () => {
  const fixedNow = new Date("2026-11-15T12:00:00Z");

  it("executes the UK manufacturing network upgrade flow across Features 01–05", () => {
    // 01 Market: UK manufacturing network upgrade offer + excluded customer
    const marketView = computeMarketMapView({
      allRows: [
        {
          accountId: "acc_uk_mfg",
          name: "Midlands Precision Ltd",
          domain: "midlandsprecision.co.uk",
          country: "GB",
          industry: "Manufacturing",
          sizeBand: "201-1000",
          technologies: ["Cisco"],
          growthSignal: "new_facility",
          customerStatus: "prospect",
          ownerUserId: "usr_seller",
          fitIndustry: true,
          fitSize: true,
          highFit: true,
          fitReasons: ["Industry matches", "Size matches"],
          incumbentName: "IncumbentTel",
          monitored: false,
          activeHypothesis: true,
          untouched: true,
          sourceFreshness: "2026-11-01T00:00:00Z",
          lastEventAt: "2026-11-01T00:00:00Z",
          membershipStatus: "eligible",
        },
        {
          accountId: "acc_existing_cust",
          name: "Existing Customer Co",
          domain: "existingcust.co.uk",
          country: "GB",
          industry: "Manufacturing",
          sizeBand: "201-1000",
          technologies: [],
          growthSignal: null,
          customerStatus: "customer",
          ownerUserId: "usr_seller",
          fitIndustry: true,
          fitSize: true,
          highFit: true,
          fitReasons: ["Industry matches", "Size matches"],
          incumbentName: null,
          monitored: true,
          activeHypothesis: false,
          untouched: false,
          sourceFreshness: null,
          lastEventAt: null,
          membershipStatus: "excluded",
        },
      ],
      filters: { industries: ["Manufacturing"] },
      annualContractMin: 2000,
      annualContractMax: 4000,
      currency: "GBP",
      snapshotTime: fixedNow.toISOString(),
    });

    expect(marketView.coverage.knownAccounts).toBe(2);
    expect(marketView.coverage.highFit).toBe(2);
    expect(marketView.coverage.untouchedHighFit).toBe(1); // customer excluded from untouched high-fit prospects
    expect(marketView.regionalTotals).toEqual([{ region: "GB", count: 2 }]);
    expect(marketView.annualPotential?.minTotal).toBe(2000);
    expect(marketView.annualPotential?.maxTotal).toBe(4000);

    // 02 Opportunity: Fixed-clock scoring with 2 independent sources
    const oppScore = scorePredictiveOpportunity({
      account: { industry: "Manufacturing", sizeBand: "201-1000" },
      playbook: {
        offerId: "offer_net",
        playbookId: "network_upgrade",
        primaryEventType: "new_facility",
        supportingEventTypes: ["network_recruitment"],
        targetIndustries: ["Manufacturing"],
        targetSizeBands: ["201-1000"],
      },
      candidates: [
        {
          evidenceId: "ev_facility",
          sourceId: "src_1",
          originKey: "origin_buyer_press",
          publisher: "Midlands Precision",
          url: "https://midlandsprecision.co.uk/news/new-plant",
          title: "New Coventry Facility Announced",
          excerpt: "Opening a new automated plant in Q1.",
          sourceKind: "buyer_published",
          eventType: "new_facility",
          eventDate: new Date("2026-11-01T00:00:00Z"), // 14 days old -> 25 recency
          status: "active",
          stale: 0,
          revokedAt: null,
          isContrary: false,
        },
        {
          evidenceId: "ev_recruit",
          sourceId: "src_2",
          originKey: "origin_job_board",
          publisher: "JobsBoard",
          url: "https://jobs.example.com/net-eng",
          title: "Network Deployment Engineer",
          excerpt: "Hiring deployment engineer for Coventry rollout.",
          sourceKind: "third_party",
          eventType: "network_recruitment",
          eventDate: new Date("2026-10-25T00:00:00Z"),
          status: "active",
          stale: 0,
          revokedAt: null,
          isContrary: false,
        },
      ],
      now: fixedNow,
    });

    expect(oppScore.eligible).toBe(true);
    if (!oppScore.eligible) throw new Error("Expected opportunity to be eligible");
    expect(oppScore.score).toBe(90); // Fit 30 + Evidence 20 + Recency 25 + Source 15
    expect(oppScore.scoreBand).toBe("high");

    // 04 Committee: Technical evaluator confirmed, economic buyer missing -> 1/6 confirmed
    const roles = DEFAULT_COMMITTEE_ROLES.map((r) => ({
      roleKey: r.roleKey,
      required: r.required,
      status: (r.roleKey === "technical_evaluator" ? "confirmed" : "missing") as "confirmed" | "missing",
      label: r.roleLabel,
      gapReason: r.roleKey === "economic_buyer" ? "No CFO or VP Ops identified yet" : null,
    }));
    const existingMembers = [
      {
        id: "cmb_1",
        contactId: "cnt_tech",
        personName: "Alex Patel",
        roleKey: "technical_evaluator",
        status: "confirmed" as const,
        humanLocked: true,
      },
    ];
    const coverage = computeCommitteeCoverage(roles, existingMembers);
    expect(coverage.display).toBe("1/6 confirmed");

    // Human-locked evaluator is protected from refresh
    const filteredSuggestions = filterNewCommitteeSuggestions(
      existingMembers,
      [{ contactId: "cnt_tech", personName: "Alex Patel", roleKey: "technical_evaluator" }],
    );
    expect(filteredSuggestions).toHaveLength(0);

    // Circular reporting line rejected
    expect(
      wouldCreateReportingCycle(
        [{ fromMemberId: "cmb_1", toMemberId: "cmb_2", kind: "reports_to" }],
        { fromMemberId: "cmb_2", toMemberId: "cmb_1", kind: "reports_to" },
      ),
    ).toBe(true);

    // 05 Competition: Incumbent contract ending in 75 days appears in 90-day view
    const contractEnd75 = new Date(fixedNow.getTime() + 75 * 86_400_000);
    expect(isWithinWindow(contractEnd75, 90, fixedNow)).toBe(true);
    expect(
      canTriggerReminder({ status: "confirmed_use", dateConfidence: "verified", effectiveDate: contractEnd75 }),
    ).toBe(true);

    // Single competitor mention produces no replacement project
    expect(
      shouldInferReplacementOpportunity([
        { status: "possible_use", evidenceType: "supplier_mention", sourceUrl: "https://news.example.com/1" },
      ]),
    ).toBe(false);

    // Two aliases matching one account dedupe to 1 account
    const groupedSuppliers = dedupeSupplierEventsByAccount([
      { accountId: "acc_uk_mfg", competitorId: "comp_1", updatedAt: fixedNow },
      { accountId: "acc_uk_mfg", competitorId: "comp_1", updatedAt: fixedNow },
    ]);
    expect(groupedSuppliers).toHaveLength(1);

    // 03 Strategy: Generates 30-day draft with budget unknown + committee gaps + incumbent renewal question
    const sections = buildDeterministicPlanSections({
      accountName: "Midlands Precision Ltd",
      rationale: oppScore.rationale,
      contraryEvidence: [],
      buyingWindow: null,
      evidenceRows: [
        {
          id: "ev_facility",
          excerpt: "Opening a new automated plant in Q1.",
          title: "New Coventry Facility Announced",
          eventType: "new_facility",
        },
      ],
      contactsRows: [{ id: "cnt_tech", name: "Alex Patel", title: "Head of IT" }],
      roleHypothesesRows: [],
      committeeGaps: roles,
      committeeMembers: existingMembers,
      incumbents: [
        {
          competitorName: "IncumbentTel",
          product: "MPLS WAN",
          status: "confirmed_use",
          dateType: "end_date",
          effectiveDate: contractEnd75,
          dateConfidence: "verified",
        },
      ],
      offer: {
        offering: "UK Manufacturing Network Upgrade",
        offerItems: [{ name: "Managed SD-WAN", proofPoints: ["99.99% uptime SLA"] }],
        buyerRoles: ["Economic Buyer", "Technical Evaluator"],
      },
      ownerId: "usr_seller",
      now: fixedNow,
    });

    expect(sections.conversation.budgetStatus).toBe("unknown");
    expect(sections.conversation.discoveryQuestions.some((q) => q.includes("IncumbentTel"))).toBe(true);
    expect(sections.whoToApproach.missingRoles.some((m) => m.role === "Economic Buyer")).toBe(true);

    // Fabricated evidence ID blocks approval
    const validCheck = validatePlanClaimEvidenceIds(sections, new Set(["ev_facility"]));
    expect(validCheck.valid).toBe(true);
    const fabricatedCheck = validatePlanClaimEvidenceIds(
      {
        ...sections,
        whyNow: {
          ...sections.whyNow,
          claims: [{ text: "Fake claim", evidenceIds: ["ev_fabricated"] }],
        },
      },
      new Set(["ev_facility"]),
    );
    expect(fabricatedCheck.valid).toBe(false);

    // Staleness flags committee & supplier updates
    const staleReasons = computePlanStaleness({
      snapshot: {
        evidenceIds: ["ev_facility"],
        contactIds: ["cnt_tech"],
        offerVersion: 1,
        committeeFingerprint: "v1",
        supplierFingerprint: "s1",
        capturedAt: fixedNow.toISOString(),
      },
      citedEvidenceIds: ["ev_facility"],
      activeEvidenceIds: new Set(["ev_facility"]),
      currentContactIds: new Set(["cnt_tech"]),
      currentOfferVersion: 1,
      currentCommitteeFingerprint: "v2",
      currentSupplierFingerprint: "s2",
    });
    expect(staleReasons).toHaveLength(2);
  });
});
