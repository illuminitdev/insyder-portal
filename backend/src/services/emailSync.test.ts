import { describe, expect, it } from "vitest";
import { findParent } from "./emailSync.js";
import { nextSyncDelay } from "../jobs/emailQueue.js";
import { startOfLocalDay } from "../utils/localTime.js";
import type { FetchedMessage } from "../providers/email/types.js";
import type { emailMessages } from "../db/schema/index.js";

type Row = typeof emailMessages.$inferSelect;

const out = (over: Partial<Row>): Row =>
  ({
    id: "e1",
    tenantId: "t",
    workspaceId: "w",
    accountId: "a",
    contactId: "c",
    mailboxId: "m",
    draftId: null,
    parentId: null,
    direction: "out",
    kind: "email",
    status: "sent",
    fromEmail: "sam@x.com",
    fromName: null,
    toEmail: "john@acme.com",
    subject: "Hello",
    bodyText: "",
    snippet: "",
    providerMessageId: "p1",
    threadId: "t1",
    internetMessageId: "<orig@x.com>",
    sentByUserId: "u1",
    occurredAt: new Date("2026-12-01T10:00:00Z"),
    createdAt: new Date(),
    ...over,
  }) as Row;

const msg = (over: Partial<FetchedMessage>): FetchedMessage => ({
  providerMessageId: "r1",
  threadId: null,
  internetMessageId: "<reply@acme.com>",
  inReplyTo: null,
  references: [],
  fromEmail: "john@acme.com",
  fromName: "John",
  toEmail: "sam@x.com",
  subject: "Re: Hello",
  text: "Yes",
  date: new Date("2026-12-01T15:00:00Z"),
  autoReply: false,
  bounce: false,
  ...over,
});

function tracked(rows: Row[]) {
  const byThread = new Map<string, Row[]>();
  const byMessageId = new Map<string, Row>();
  for (const r of rows) {
    if (r.threadId) byThread.set(r.threadId, [...(byThread.get(r.threadId) ?? []), r]);
    if (r.internetMessageId) byMessageId.set(r.internetMessageId, r);
  }
  return { byThread, byMessageId, outbound: rows.filter((r) => r.direction === "out") };
}

describe("findParent", () => {
  it("matches by provider thread", () => {
    const e = out({});
    expect(findParent(msg({ threadId: "t1" }), tracked([e]))?.id).toBe("e1");
  });

  it("matches SMTP replies by In-Reply-To", () => {
    const e = out({ threadId: null });
    expect(findParent(msg({ inReplyTo: "<orig@x.com>" }), tracked([e]))?.id).toBe("e1");
  });

  it("matches a bounce by the Message-ID it quotes", () => {
    const e = out({ threadId: null });
    const bounce = msg({ fromEmail: "mailer-daemon@x.com", bounce: true, rawText: "Original-Message-ID: <orig@x.com>" });
    expect(findParent(bounce, tracked([e]))?.id).toBe("e1");
  });

  it("ignores unrelated mail", () => {
    expect(findParent(msg({ threadId: "other" }), tracked([out({})]))).toBeNull();
  });
});

describe("nextSyncDelay", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  it("checks every 15 min for 2 days, hourly to 14 days, then stops", () => {
    expect(nextSyncDelay(new Date(now - 3600_000), now)).toBe(900);
    expect(nextSyncDelay(new Date(now - 5 * 86_400_000), now)).toBe(3600);
    expect(nextSyncDelay(new Date(now - 20 * 86_400_000), now)).toBeNull();
    expect(nextSyncDelay(null, now)).toBeNull();
  });
});

describe("startOfLocalDay", () => {
  it("finds local midnight in another timezone", () => {
    const now = new Date("2026-12-10T02:30:00Z");
    expect(startOfLocalDay("Asia/Kolkata", now).toISOString()).toBe("2026-12-09T18:30:00.000Z");
    expect(startOfLocalDay("Europe/London", now).toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(startOfLocalDay("America/New_York", now).toISOString()).toBe("2026-12-09T05:00:00.000Z");
  });
});
