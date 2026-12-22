import { describe, expect, it } from "vitest";
import { computeReadingTimeMin, slugifyBlogTitle } from "./blog.js";

describe("blog helpers", () => {
  it("slugifies titles cleanly", () => {
    expect(slugifyBlogTitle("How Buying Signals Beat Cold Lists!")).toBe("how-buying-signals-beat-cold-lists");
    expect(slugifyBlogTitle("  RevOps & CRM Sync: 2026 Guide  ")).toBe("revops-crm-sync-2026-guide");
  });

  it("computes reading time with a 1-minute floor", () => {
    expect(computeReadingTimeMin("short post")).toBe(1);
    expect(computeReadingTimeMin(Array.from({ length: 450 }, () => "word").join(" "))).toBe(3);
  });
});
