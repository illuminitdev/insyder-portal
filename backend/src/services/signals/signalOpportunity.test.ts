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

  const match = (title: string, excerpt: string, kind: string, items: object[], companyName = "Acme") =>
    buildSignalOpportunity({
      companyName,
      signal: { kind, observedFact: null, hypothesis: null },
      evidence: { sourceTitle: title, excerpt, publisher: "BBC", sourceUrl: "https://bbc.com/x" },
      offerItemsJson: JSON.stringify(items),
    });
  const NO_FIT = { productName: null, productDescription: null, angle: null };

  it("says there is no fit instead of recommending an unrelated product", () => {
    expect(
      match("Acme opens new data centre in Leeds", "Acme opened a GPU facility", "expansion", [
        { name: "Payroll outsourcing", description: "Monthly payslips and pensions" },
        { name: "Office cleaning", description: "Daily janitorial visits" },
      ]),
    ).toEqual(NO_FIT);
  });

  it("matches whole words only", () => {
    // "art" is inside "starts" and "partnership"; "ai" is inside "retail"
    expect(match("Acme starts retail partnership", "Acme starts a retail partnership", "other", [{ name: "Art hire", description: "AI paintings" }])).toEqual(NO_FIT);
  });

  it("does not match on generic words or on the company's own name", () => {
    expect(match("Acme reports new business data", "New customer services team", "web_signal", [{ name: "Data services", description: "Business team support" }])).toEqual(NO_FIT);
    expect(match("Acme Cloud sponsors a marathon", "Acme Cloud sponsors runners", "web_signal", [{ name: "Cloud hosting", description: "UK hosting" }], "Acme Cloud")).toEqual(NO_FIT);
  });

  it("matches across word forms and UK/US spelling, and the angle reads properly", () => {
    const res = match("Acme opens facility", "Acme opened a GPU data center in Leeds.", "expansion", [
      { name: "Payroll", description: "Payslips" },
      { name: "Data centre cooling", description: "Cooling design", bestFor: "SaaS firms." },
    ]);
    expect(res!.productName).toBe("Data centre cooling");
    expect(res!.angle).toBe("Lead with Data centre cooling, tied to their GPU data center in Leeds. Best for: SaaS firms.");
  });
});
