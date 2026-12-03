import { describe, expect, it } from "vitest";
import { classify, messageIdsIn, parseRawEmail, snippetOf, stripQuoted } from "./parse.js";

const none = () => null;

describe("stripQuoted", () => {
  it("keeps only the new text of a Gmail reply", () => {
    const text = "Thanks, let's talk next week.\n\nOn Mon, 1 Dec 2026 at 10:00, Sam Patel <sam@x.com> wrote:\n> Hi John";
    expect(stripQuoted(text)).toBe("Thanks, let's talk next week.");
  });

  it("handles Gmail's two-line quote header", () => {
    expect(stripQuoted("Yes please\n\nOn Mon, 1 Dec 2026 at 10:00, Sam Patel\n<sam@x.com> wrote:\n> Hi")).toBe("Yes please");
  });

  it("cuts an Outlook reply at From/Sent", () => {
    const text = "Sounds good\r\n\r\nFrom: Sam Patel <sam@x.com>\r\nSent: Monday, 1 December 2026 10:00\r\nTo: John\r\nHi";
    expect(stripQuoted(text)).toBe("Sounds good");
  });

  it("makes a one-line snippet", () => {
    expect(snippetOf("Line one\nline two\n> quoted")).toBe("Line one line two");
  });
});

describe("classify", () => {
  it("spots bounces from the mailer daemon", () => {
    expect(classify({ fromEmail: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)", header: none }).bounce).toBe(true);
    expect(classify({ fromEmail: "postmaster@outlook.com", subject: "Undeliverable: Hello", header: none }).bounce).toBe(true);
  });

  it("spots out-of-office replies", () => {
    expect(classify({ fromEmail: "john@acme.com", subject: "Automatic reply: Hello", header: none }).autoReply).toBe(true);
    const header = (n: string) => (n === "auto-submitted" ? "auto-replied" : null);
    expect(classify({ fromEmail: "john@acme.com", subject: "Re: Hello", header }).autoReply).toBe(true);
  });

  it("treats a person's answer as a real reply", () => {
    const r = classify({ fromEmail: "john@acme.com", subject: "Re: Undeliverable promises", header: none });
    expect(r).toEqual({ bounce: false, autoReply: false });
  });
});

describe("parseRawEmail", () => {
  it("reads headers, threading ids and text", async () => {
    const raw = [
      "From: John Smith <John@Acme.com>",
      "To: sam@x.com",
      "Subject: Re: Quick question",
      "Message-ID: <reply-1@acme.com>",
      "In-Reply-To: <orig-1@x.com>",
      "References: <root@x.com> <orig-1@x.com>",
      "Date: Mon, 01 Dec 2026 15:40:00 +0000",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Happy to chat.",
      "",
      "On Mon, 1 Dec 2026 at 10:00, Sam <sam@x.com> wrote:",
      "> Hi John",
    ].join("\r\n");
    const m = await parseRawEmail(raw, { providerMessageId: "g1", threadId: "t1" });
    expect(m.fromEmail).toBe("john@acme.com");
    expect(m.fromName).toBe("John Smith");
    expect(m.internetMessageId).toBe("<reply-1@acme.com>");
    expect(m.inReplyTo).toBe("<orig-1@x.com>");
    expect(m.references).toEqual(["<root@x.com>", "<orig-1@x.com>"]);
    expect(m.bounce).toBe(false);
    expect(snippetOf(m.text)).toBe("Happy to chat.");
  });

  it("finds Message-IDs in a header", () => {
    expect(messageIdsIn("<a@b> <c@d>")).toEqual(["<a@b>", "<c@d>"]);
  });
});
