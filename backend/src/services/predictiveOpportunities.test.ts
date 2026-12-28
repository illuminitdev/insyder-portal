import { describe, expect, it } from "vitest";
import {
  scorePredictiveOpportunity,
  type EvidenceCandidate,
  type PlaybookRuleInput,
} from "./predictiveOpportunities.js";

const FIXED_NOW = new Date("2026-12-22T12:00:00.000Z");

const PLAYBOOK: PlaybookRuleInput = {
  offerId: "offer-1",
  playbookId: "pb-network",
  primaryEventType: "new_facility",
  supportingEventTypes: ["network_recruitment"],
  targetIndustries: ["Manufacturing"],
  targetSizeBands: ["201-1000"],
};

function daysAgo(days: number): Date {
  return new Date(FIXED_NOW.getTime() - days * 86_400_000);
}

function makeCandidate(overrides: Partial<EvidenceCandidate> = {}): EvidenceCandidate {
  return {
    evidenceId: "ev-1",
    sourceId: "src-1",
    originKey: "origin-1",
    publisher: "Acme Manufacturing",
    url: "https://acme.co.uk/news/facility",
    title: "New UK facility announced",
    excerpt: "Acme announces new UK plant",
    sourceKind: "buyer_published",
    eventType: "new_facility",
    eventDate: daysAgo(20),
    status: "active",
    stale: 0,
    revokedAt: null,
    isContrary: false,
    ...overrides,
  };
}

describe("scorePredictiveOpportunity (Feature 02 acceptance)", () => {
  it("scores 80 for both fit checks + 2 origins + 20-day newest event + buyer announcement", () => {
    const res = scorePredictiveOpportunity({
      account: { industry: "Manufacturing", sizeBand: "201-1000" },
      playbook: PLAYBOOK,
      now: FIXED_NOW,
      candidates: [
        makeCandidate({
          evidenceId: "ev-1",
          originKey: "origin-buyer",
          sourceKind: "buyer_published",
          eventType: "new_facility",
          eventDate: daysAgo(20),
        }),
        makeCandidate({
          evidenceId: "ev-2",
          sourceId: "src-2",
          originKey: "origin-recruiter",
          sourceKind: "third_party",
          eventType: "network_recruitment",
          eventDate: daysAgo(25),
        }),
      ],
    });

    expect(res.eligible).toBe(true);
    if (res.eligible) {
      expect(res.score).toBe(80);
      expect(res.scoreBand).toBe("high");
      expect(res.factorBreakdown).toEqual({ fit: 30, evidence: 20, recency: 15, source: 15 });
    }
  });

  it("removes eligibility when second source is a syndicated reprint sharing the same origin", () => {
    const res = scorePredictiveOpportunity({
      account: { industry: "Manufacturing", sizeBand: "201-1000" },
      playbook: PLAYBOOK,
      now: FIXED_NOW,
      candidates: [
        makeCandidate({ evidenceId: "ev-1", originKey: "same-origin", eventType: "new_facility" }),
        makeCandidate({
          evidenceId: "ev-2",
          sourceId: "src-reprint",
          originKey: "same-origin",
          eventType: "network_recruitment",
        }),
      ],
    });

    expect(res.eligible).toBe(false);
  });

  it("qualifies on day 90 and excludes day 91", () => {
    const day90 = scorePredictiveOpportunity({
      account: { industry: "Manufacturing", sizeBand: "201-1000" },
      playbook: PLAYBOOK,
      now: FIXED_NOW,
      candidates: [
        makeCandidate({ evidenceId: "ev-1", originKey: "o1", sourceKind: "third_party", eventType: "new_facility", eventDate: daysAgo(90) }),
        makeCandidate({ evidenceId: "ev-2", originKey: "o2", sourceKind: "third_party", eventType: "network_recruitment", eventDate: daysAgo(90) }),
      ],
    });
    expect(day90.eligible).toBe(true);
    if (day90.eligible) {
      expect(day90.factorBreakdown.recency).toBe(5);
    }

    const day91 = scorePredictiveOpportunity({
      account: { industry: "Manufacturing", sizeBand: "201-1000" },
      playbook: PLAYBOOK,
      now: FIXED_NOW,
      candidates: [
        makeCandidate({ evidenceId: "ev-1", originKey: "o1", eventType: "new_facility", eventDate: daysAgo(91) }),
        makeCandidate({ evidenceId: "ev-2", originKey: "o2", eventType: "network_recruitment", eventDate: daysAgo(91) }),
      ],
    });
    expect(day91.eligible).toBe(false);
  });

  it("ignores future and undated events", () => {
    const res = scorePredictiveOpportunity({
      account: { industry: "Manufacturing", sizeBand: "201-1000" },
      playbook: PLAYBOOK,
      now: FIXED_NOW,
      candidates: [
        makeCandidate({ evidenceId: "ev-1", originKey: "o1", eventType: "new_facility", eventDate: null }),
        makeCandidate({
          evidenceId: "ev-2",
          originKey: "o2",
          eventType: "network_recruitment",
          eventDate: new Date(FIXED_NOW.getTime() + 86_400_000),
        }),
      ],
    });
    expect(res.eligible).toBe(false);
  });

  it("enforces configured supportingEventTypes and requires a fresh qualifying pair after dismissal", () => {
    const wrongSupport = scorePredictiveOpportunity({
      account: { industry: "Manufacturing", sizeBand: "201-1000" },
      playbook: PLAYBOOK,
      now: FIXED_NOW,
      candidates: [
        makeCandidate({ evidenceId: "ev-1", originKey: "o1", eventType: "new_facility", eventDate: daysAgo(5) }),
        makeCandidate({ evidenceId: "ev-2", originKey: "o2", eventType: "unrelated_event", eventDate: daysAgo(5) }),
      ],
    });
    expect(wrongSupport.eligible).toBe(false);

    const dismissedAt = daysAgo(10);
    const oldOnly = scorePredictiveOpportunity({
      account: { industry: "Manufacturing", sizeBand: "201-1000" },
      playbook: PLAYBOOK,
      now: FIXED_NOW,
      dismissedAt,
      candidates: [
        makeCandidate({ evidenceId: "ev-1", originKey: "o1", eventType: "new_facility", eventDate: daysAgo(15) }),
        makeCandidate({ evidenceId: "ev-2", originKey: "o2", eventType: "network_recruitment", eventDate: daysAgo(5) }),
      ],
    });
    expect(oldOnly.eligible).toBe(false);

    const freshPair = scorePredictiveOpportunity({
      account: { industry: "Manufacturing", sizeBand: "201-1000" },
      playbook: PLAYBOOK,
      now: FIXED_NOW,
      dismissedAt,
      candidates: [
        makeCandidate({ evidenceId: "ev-1", originKey: "o1", eventType: "new_facility", eventDate: daysAgo(3) }),
        makeCandidate({ evidenceId: "ev-2", originKey: "o2", eventType: "network_recruitment", eventDate: daysAgo(2) }),
      ],
    });
    expect(freshPair.eligible).toBe(true);
  });
});
