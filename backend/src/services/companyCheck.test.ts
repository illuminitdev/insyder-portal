import { describe, expect, it } from "vitest";
import { makeCompanyCheck } from "./companyCheck.js";

describe("makeCompanyCheck", () => {
  const check = makeCompanyCheck({
    known: [
      { name: "Acme Ltd", domain: "acme.com" },
      { name: "Xi Logistics", domain: null },
    ],
    blocked: ["theta.co.uk", "Rival Group"],
  });

  it("recognises known companies by website or name", () => {
    expect(check({ name: "Acme UK", website: "https://www.acme.com/about" })).toBe("known");
    expect(check({ name: "ACME Limited", website: null })).toBe("known");
    expect(check({ name: "Xi Logistics", website: "xi.co.uk" })).toBe("known");
  });

  it("treats the same name with a different website as another company", () => {
    expect(check({ name: "Acme", website: "acme.de" })).toBe("new");
  });

  it("blocks suppressed and excluded companies, by domain or name", () => {
    expect(check({ name: "Theta", website: "theta.co.uk" })).toBe("blocked");
    expect(check({ name: "Rival", website: "rival.io" })).toBe("blocked");
  });

  it("reports results that name no company", () => {
    expect(check({ name: null, website: null })).toBe("unmatched");
    expect(check({ name: "Supply of servers", website: null })).toBe("unmatched");
  });
});
