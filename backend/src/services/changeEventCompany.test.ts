import { describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({ getDb: () => ({}) }));
const { resolveCompany } = await import("./changeEventCompany.js");

const list = [
  { id: "a1", name: "Premier Systems" },
  { id: "a2", name: "Evolve" },
  { id: "a3", name: "Spaulding Hospital" },
];
const bySource = new Map([
  ["https://news.com/one", new Set(["a3"])],
  ["https://news.com/two", new Set(["a1", "a3"])],
]);
const run = (title: string, detail: string | null = null, accountId: string | null = null) =>
  resolveCompany({ title, detail, accountId }, list, bySource);

describe("resolveCompany", () => {
  it("uses the linked account first", () => {
    expect(run("Any news", null, "a2").companyName).toBe("Evolve");
  });

  it("finds the account that cites the same source, unless several do", () => {
    const one = run("Capacity crisis", "Text. Source: https://www.news.com/one?utm_source=x");
    expect(one.account?.id).toBe("a3");
    expect(one.sourceUrl).toBe("https://www.news.com/one?utm_source=x");
    expect(run("Capacity crisis", "Text. Source: https://news.com/two").account).toBeNull();
  });

  it("matches a full account name in the text, but not one-word names or several accounts", () => {
    expect(run("Growth", "Premier Systems opens an office").account?.id).toBe("a1");
    expect(run("Data centres evolve quickly").account).toBeNull();
    expect(run("Premier Systems wins Spaulding Hospital deal").account).toBeNull();
  });

  it("reads the employer from a job title when it isn't an account", () => {
    expect(run("VP, Enterprise Procurement at Premierinc")).toMatchObject({ account: null, companyName: "Premierinc" });
    expect(run("India's data centre expansion").companyName).toBeNull();
  });
});
