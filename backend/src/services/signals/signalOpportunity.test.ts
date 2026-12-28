import { describe, expect, it } from "vitest";
import { buildSignalOpportunity } from "./signalOpportunity.js";

describe("buildSignalOpportunity", () => {
  it("returns null when no products or offering are configured", () => {
    const res = buildSignalOpportunity({
      companyName: "Acme Corp",
      signal: { kind: "expansion", observedFact: "Opening a new data centre", hypothesis: null },
      evidence: {
        sourceTitle: "Acme Corp opens new data centre",
        excerpt: "Acme Corp announced a £20M data centre expansion in Manchester.",
        publisher: "Tech News",
        sourceUrl: "https://news.example.com/acme",
      },
      offerItemsJson: "[]",
      offering: "",
    });
    expect(res).toBeNull();
  });

  it("matches the most relevant product to the signal and builds an angle", () => {
    const offerItemsJson = JSON.stringify([
      {
        name: "SOC 2 Compliance Automation",
        description: "Automates security audits and compliance evidence collection.",
        bestFor: "SaaS teams preparing for enterprise procurement",
      },
      {
        name: "Cloud Migration Accelerator",
        description: "Zero-downtime AWS and Azure workload migration services.",
        bestFor: "Enterprises modernizing legacy infrastructure to the cloud",
        proofPoints: "40% faster cutover",
      },
    ]);

    const res = buildSignalOpportunity({
      companyName: "Acme Corp",
      signal: { kind: "refresh", observedFact: "Migrating workloads to AWS", hypothesis: null },
      evidence: {
        sourceTitle: "Acme Corp announces AWS cloud migration",
        excerpt: "Acme Corp is modernizing to cloud-native architecture on AWS.",
        publisher: "Cloud Weekly",
        sourceUrl: "https://cloudweekly.example.com/acme-aws",
      },
      offerItemsJson,
    });

    expect(res).not.toBeNull();
    expect(res!.productName).toBe("Cloud Migration Accelerator");
    expect(res!.angle).toContain("Cloud Migration Accelerator");
    expect(res!.angle).toContain("40% faster cutover");
  });

  it("falls back to offering text when offerItemsJson is empty", () => {
    const res = buildSignalOpportunity({
      companyName: "Beta Ltd",
      signal: { kind: "infra_hiring", observedFact: "Hiring Head of Platform", hypothesis: null },
      evidence: {
        sourceTitle: "Head of Platform - Beta Ltd",
        excerpt: "Seeking a Head of Platform to scale Kubernetes infrastructure.",
        publisher: "Greenhouse",
        sourceUrl: "https://boards.greenhouse.io/beta/jobs/1",
      },
      offerItemsJson: "[]",
      offering: "Specialist DevOps and platform engineering recruitment",
    });

    expect(res).not.toBeNull();
    expect(res!.productName).toBe("Specialist DevOps and platform engineering recruitment");
    expect(res!.angle).toContain("Head of Platform");
  });
});
