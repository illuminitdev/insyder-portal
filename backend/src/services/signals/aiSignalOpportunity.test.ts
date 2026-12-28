import { beforeEach, describe, expect, it, vi } from "vitest";

const exa = vi.hoisted(() => ({ answer: {} as unknown, questions: [] as string[] }));
vi.mock("../../config/env.js", () => ({ getEnv: () => ({ EXA_API_KEY: "test-key" }) }));
vi.mock("../../db/client.js", () => ({ getDb: () => ({}) }));
vi.mock("exa-js", () => ({
  Exa: class {
    async answer(question: string) {
      exa.questions.push(question);
      return { answer: exa.answer };
    }
  },
}));

const { matchSignalsWithAi } = await import("./aiSignalOpportunity.js");

const run = () =>
  matchSignalsWithAi({
    company: { name: "Acme", summary: null, industry: null, country: "GB" },
    seller: {
      company: "Us",
      offering: null,
      products: [
        { name: "Data centre cooling", description: "Cooling design" },
        { name: "Payroll", description: "Payslips" },
      ],
    },
    signals: ["e1", "e2", "e3"].map((evidenceId) => ({ evidenceId, kind: "expansion", title: evidenceId, excerpt: "opening a new site" })),
  });

beforeEach(() => {
  exa.questions = [];
});

/** An answer that passes the need checks */
const need = { needQuote: "opening a new site", quoteIsAboutProduct: true, companyCanBuy: true };

describe("matchSignalsWithAi", () => {
  it("matches all signals in one call and maps ids back to our product names", async () => {
    exa.answer = {
      matches: [
        { signal: "signal-b", product: null, angle: null, reason: "Only a job title." },
        { ...need, signal: "signal-a", product: "data centre cooling", angle: "Lead with cooling for the Leeds site.", reason: "New data centre." },
        { ...need, signal: "signal-c", product: "Payroll", angle: "Lead with payroll.", reason: "Hiring." },
      ],
    };
    const out = await run();
    expect(exa.questions).toHaveLength(1);
    expect(out.get("e1")).toEqual({
      productName: "Data centre cooling",
      productDescription: "Cooling design",
      angle: "Lead with cooling for the Leeds site.",
      reason: "New data centre.",
    });
    expect(out.get("e2")).toEqual({ productName: null, productDescription: null, angle: null, reason: "Only a job title." });
    expect(out.get("e3")!.productName).toBe("Payroll");
  });

  it("leaves out made-up products, missing angles and skipped signals, so they are tried again", async () => {
    exa.answer = {
      matches: [
        { ...need, signal: "signal-a", product: "Magic beans", angle: "Buy this", reason: "x" },
        { ...need, signal: "signal-b", product: "data centre cooling", angle: "", reason: "x" },
      ],
    };
    expect((await run()).size).toBe(0);
    exa.answer = { matches: "nope" };
    expect((await run()).size).toBe(0);
  });

  it("turns a product without a quoted, relevant need into no fit", async () => {
    const pick = { ...need, product: "Payroll", angle: "Lead with payroll.", reason: "They have staff." };
    exa.answer = {
      matches: [
        { ...pick, signal: "signal-a", needQuote: "looking for a payroll partner" },
        { ...pick, signal: "signal-b", quoteIsAboutProduct: false },
        { ...pick, signal: "signal-c", companyCanBuy: false },
      ],
    };
    const out = await run();
    expect([...out.values()].map((o) => o.productName)).toEqual([null, null, null]);
  });
});
