import { simpleParser, type AddressObject } from "mailparser";
import type { FetchedMessage } from "./types.js";

const MAX_TEXT = 20_000;

/** "<a@b>" → "<a@b>"; "a@b" → "<a@b>"; anything else → null */
export function normalizeMessageId(id: string | null | undefined): string | null {
  const v = id?.trim();
  if (!v) return null;
  return v.startsWith("<") ? v : `<${v}>`;
}

/** All Message-IDs in a References / In-Reply-To header value */
export function messageIdsIn(value: string | string[] | null | undefined): string[] {
  const s = Array.isArray(value) ? value.join(" ") : (value ?? "");
  return [...s.matchAll(/<[^<>\s]+>/g)].map((m) => m[0]);
}

const BOUNCE_SENDER = /^(mailer-daemon|postmaster|mail-daemon|maildaemon|bounces?)@/i;
const BOUNCE_SUBJECT =
  /(undeliverable|undelivered mail|delivery status notification \(failure\)|delivery (has )?failed|mail delivery (failed|subsystem)|returned mail|failure notice|could not be delivered|message not delivered)/i;
const AUTO_SUBJECT = /^\s*(automatic reply|auto(matic)?[- ]?(reply|response)|out of (the )?office|ooo\b|autoreply|auto:|away:)/i;

/**
 * Bounces (delivery failures) and automatic replies (out of office) are told apart from real replies,
 * so only a person answering counts as "Replied".
 */
export function classify(input: {
  fromEmail: string;
  subject: string;
  header: (name: string) => string | null;
}): { bounce: boolean; autoReply: boolean } {
  const contentType = (input.header("content-type") ?? "").toLowerCase();
  const bounce =
    BOUNCE_SENDER.test(input.fromEmail) ||
    (contentType.includes("multipart/report") && contentType.includes("delivery-status")) ||
    (BOUNCE_SUBJECT.test(input.subject) && /daemon|postmaster|bounce|noreply|no-reply/i.test(input.fromEmail));
  const autoSubmitted = (input.header("auto-submitted") ?? "").toLowerCase();
  const precedence = (input.header("precedence") ?? "").toLowerCase();
  const autoReply =
    !bounce &&
    ((autoSubmitted !== "" && autoSubmitted !== "no") ||
      input.header("x-autoreply") !== null ||
      input.header("x-autorespond") !== null ||
      precedence === "auto_reply" ||
      AUTO_SUBJECT.test(input.subject));
  return { bounce, autoReply };
}

/** The new part of a reply: everything before the quoted earlier email. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const next = lines[i + 1] ?? "";
    if (/^\s*>/.test(line)) break;
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(line)) break;
    if (/^_{5,}$/.test(line.trim())) break;
    // "On Mon, 1 Dec 2026 at 10:00, Sam <sam@x.com> wrote:" (Gmail wraps it over two lines sometimes)
    if (/^On .{6,}(wrote|schreef|a écrit|escribió):?\s*$/i.test(line) || (/^On .{6,}$/.test(line) && /wrote:\s*$/i.test(next))) break;
    // Outlook: "From: …" followed by "Sent: …" / "Date: …"
    if (/^\s*From:\s.+/i.test(line) && /^\s*(Sent|Date):\s.+/i.test(next)) break;
    out.push(line);
  }
  return out.join("\n").trim();
}

export function snippetOf(text: string, max = 280): string {
  const s = stripQuoted(text).replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function firstAddress(a: AddressObject | AddressObject[] | undefined) {
  const obj = Array.isArray(a) ? a[0] : a;
  const v = obj?.value?.[0];
  return { email: (v?.address ?? "").toLowerCase(), name: v?.name?.trim() || null };
}

/** Parse a complete RFC 822 message (Gmail "raw", IMAP source, Graph MIME). */
export async function parseRawEmail(
  raw: Buffer | string,
  ids: { providerMessageId?: string; threadId: string | null; date?: Date },
): Promise<FetchedMessage> {
  const m = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true });
  const from = firstAddress(m.from);
  const to = firstAddress(m.to);
  const header = (name: string) => {
    const v = m.headers.get(name);
    if (v === undefined || v === null) return null;
    if (typeof v === "string") return v;
    if (typeof v === "object" && "value" in (v as object)) {
      const o = v as { value: string; params?: Record<string, string> };
      const params = Object.entries(o.params ?? {})
        .map(([k, p]) => `${k}=${p}`)
        .join("; ");
      return params ? `${o.value}; ${params}` : o.value;
    }
    return String(v);
  };
  const subject = m.subject ?? "";
  const internetMessageId = normalizeMessageId(m.messageId);
  const { bounce, autoReply } = classify({ fromEmail: from.email, subject, header });
  const rawText = typeof raw === "string" ? raw : raw.toString("utf8");
  return {
    providerMessageId: ids.providerMessageId ?? internetMessageId ?? `nomsgid:${from.email}:${m.date?.getTime() ?? Date.now()}`,
    threadId: ids.threadId,
    internetMessageId,
    inReplyTo: normalizeMessageId(typeof m.inReplyTo === "string" ? messageIdsIn(m.inReplyTo)[0] ?? m.inReplyTo : null),
    references: messageIdsIn(m.references),
    fromEmail: from.email,
    fromName: from.name,
    toEmail: to.email,
    subject,
    text: (m.text ?? "").slice(0, MAX_TEXT),
    date: ids.date ?? m.date ?? new Date(),
    autoReply,
    bounce,
    ...(bounce ? { rawText: rawText.slice(0, 200_000) } : {}),
  };
}
