import { and, eq, inArray, type SQL } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { accounts, evidence, sources, type changeEvents } from "../db/schema/index.js";
import { canonicalizeUrl } from "../utils/normalize.js";

type ChangeEventRow = typeof changeEvents.$inferSelect;
type AccountRef = { id: string; name: string };
export type ChangeEventCompany = {
  /** The account this news is about, when we have one */
  account: AccountRef | null;
  /** Its name, or the employer named in a job ad's title; null for general news */
  companyName: string | null;
  sourceUrl: string | null;
};

/** Monitors store the source at the end of the detail text ("… Source: https://…") */
export function sourceUrlOf(detail: string | null): string | null {
  return /\bSource: (https?:\/\/\S+)\s*$/i.exec(detail ?? "")?.[1] ?? null;
}

/** "Procurement Manager at Imc" → "Imc" */
function employerInTitle(title: string): string | null {
  return /\sat\s+([A-Z0-9][^|–—:,]{1,60})$/.exec(title.trim())?.[1]?.trim() ?? null;
}

/**
 * Works out which company a monitor's news is about: the linked account, else the only account
 * citing the same source, else the only account whose full name is written in the news. One-word
 * names ("Evolve") are too easily ordinary words, so those never match by name.
 */
export function resolveCompany(
  event: Pick<ChangeEventRow, "accountId" | "title" | "detail">,
  accountList: AccountRef[],
  accountsBySource: Map<string, Set<string>>,
): ChangeEventCompany {
  const sourceUrl = sourceUrlOf(event.detail);
  const byId = (id: string | undefined) => accountList.find((a) => a.id === id) ?? null;
  let account = event.accountId ? byId(event.accountId) : null;
  if (!account && !event.accountId) {
    const citing = sourceUrl ? accountsBySource.get(canonicalizeUrl(sourceUrl)) : undefined;
    if (citing?.size === 1) account = byId([...citing][0]);
    if (!account) {
      const plain = (t: string) => ` ${t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
      const text = plain(`${event.title} ${(event.detail ?? "").replace(/\bSource: \S+\s*$/i, "")}`);
      const named = accountList.filter((a) => plain(a.name).trim().includes(" ") && text.includes(plain(a.name)));
      if (named.length === 1) account = named[0]!;
    }
  }
  return { account, companyName: account?.name ?? employerInTitle(event.title), sourceUrl };
}

/** Adds the company to each event. `scope` limits which accounts the viewer may see. */
export async function withCompanies<T extends ChangeEventRow>(
  events: T[],
  workspaceId: string,
  scope: SQL,
): Promise<Array<T & ChangeEventCompany>> {
  if (!events.length) return [];
  const db = getDb();
  const urls = [...new Set(events.map((e) => sourceUrlOf(e.detail)).filter((u): u is string => Boolean(u)).map(canonicalizeUrl))];
  const [accountList, cited] = await Promise.all([
    db.select({ id: accounts.id, name: accounts.name }).from(accounts).where(scope),
    urls.length
      ? db
          .select({ url: sources.canonicalUrl, accountId: evidence.accountId })
          .from(evidence)
          .innerJoin(sources, eq(evidence.sourceId, sources.id))
          .where(and(eq(evidence.workspaceId, workspaceId), inArray(sources.canonicalUrl, urls)))
      : Promise.resolve([]),
  ]);
  const accountsBySource = new Map<string, Set<string>>();
  for (const c of cited) accountsBySource.set(c.url, (accountsBySource.get(c.url) ?? new Set()).add(c.accountId));
  return events.map((e) => ({ ...e, ...resolveCompany(e, accountList, accountsBySource) }));
}
