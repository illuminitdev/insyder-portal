import type { CompanyCheck } from "../providers/research/types.js";
import { companyDomain, companyNameKey, normalizeDomain } from "../utils/normalize.js";
import { looksLikeNotACompany } from "./companyWebsite.js";

/**
 * Decides whether a company named by a search result is new to the workspace. News articles are
 * hosted on the publisher's site, so excluding a company's own domain at the provider does not
 * keep articles about it out: the company itself has to be checked.
 */
export function makeCompanyCheck(input: {
  /** Every account of the workspace, archived and merged ones included */
  known: Array<{ name: string; domain: string | null }>;
  /** Suppressed domains, and offer exclusions (domains or company names) */
  blocked: string[];
}): CompanyCheck {
  const knownDomains = new Set<string>();
  /** Name key → true when an account with that name has no website */
  const knownNames = new Map<string, boolean>();
  for (const a of input.known) {
    const domain = normalizeDomain(a.domain);
    if (domain) knownDomains.add(domain);
    const key = companyNameKey(a.name);
    if (key) knownNames.set(key, (knownNames.get(key) ?? false) || !domain);
  }
  const blockedDomains = new Set(input.blocked.map((b) => normalizeDomain(b)).filter((d): d is string => Boolean(d)));
  const blockedNames = new Set(input.blocked.filter((b) => !normalizeDomain(b)).map(companyNameKey).filter(Boolean));

  return (company) => {
    const rawName = company.name?.trim() || null;
    const name = rawName && !looksLikeNotACompany(rawName) ? rawName : null;
    const domain = companyDomain(company.website);
    if (!name && !domain) return "unmatched";
    const key = name ? companyNameKey(name) : "";
    if ((domain && blockedDomains.has(domain)) || (key && blockedNames.has(key))) return "blocked";
    if (domain && knownDomains.has(domain)) return "known";
    // The same name with a different website may be a different legal entity, so it counts as new
    if (key && knownNames.has(key) && (!domain || knownNames.get(key))) return "known";
    return "new";
  };
}
