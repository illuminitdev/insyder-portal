import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { isProduction } from "../../config/env.js";
import { MailError, type OutgoingEmail, type SentEmail, type SmtpCredential } from "./types.js";

const TIMEOUT = 20_000;

/** True for loopback, private, link-local and other non-public addresses (IPv4 and IPv6). */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

/**
 * Mail servers are typed in by customers, so in production they must be public hosts: the API must
 * not be usable to probe our own network. Local development allows anything (e.g. a local test server).
 */
async function assertPublicHost(host: string) {
  if (!isProduction()) return;
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new MailError(`Couldn't find the server "${host}". Check the spelling.`);
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new MailError(`"${host}" isn't a public mail server`);
  }
}

function transport(c: SmtpCredential) {
  return nodemailer.createTransport({
    host: c.smtpHost,
    port: c.smtpPort,
    // 465 is TLS from the start; 587/25 upgrade with STARTTLS, which is then required
    secure: c.smtpPort === 465,
    requireTLS: c.smtpPort !== 465,
    auth: { user: c.username, pass: c.password },
    connectionTimeout: TIMEOUT,
    greetingTimeout: TIMEOUT,
    socketTimeout: TIMEOUT,
  });
}

/** Readable reason for a refused login or unreachable server. */
function smtpReason(err: unknown, what: "SMTP" | "IMAP") {
  const e = err as { code?: string; responseCode?: number; authenticationFailed?: boolean; message?: string };
  if (e.code === "EAUTH" || e.responseCode === 535 || e.authenticationFailed) {
    return `The ${what} server refused the username or password. Many providers need an app password instead of your normal password.`;
  }
  if (e.code === "ETIMEDOUT" || e.code === "ECONNECTION" || e.code === "ECONNREFUSED" || e.code === "ENOTFOUND") {
    return `Couldn't reach the ${what} server. Check the server name and port.`;
  }
  return `${what}: ${e.message ?? "the server didn't accept the connection"}`;
}

/** Log in to both servers without sending anything. */
export async function verifySmtpCredential(c: SmtpCredential) {
  await assertPublicHost(c.smtpHost);
  await assertPublicHost(c.imapHost);
  const t = transport(c);
  try {
    await t.verify();
  } catch (err) {
    throw new MailError(smtpReason(err, "SMTP"), true);
  } finally {
    t.close();
  }

  const imap = new ImapFlow({
    host: c.imapHost,
    port: c.imapPort,
    secure: c.imapPort === 993,
    auth: { user: c.username, pass: c.password },
    logger: false,
    connectionTimeout: TIMEOUT,
    greetingTimeout: TIMEOUT,
    socketTimeout: TIMEOUT,
  });
  imap.on("error", () => undefined);
  try {
    await imap.connect();
    await imap.logout();
  } catch (err) {
    imap.close();
    throw new MailError(smtpReason(err, "IMAP"), true);
  }
}

function mailOptions(msg: OutgoingEmail) {
  return {
    from: msg.fromName ? { name: msg.fromName, address: msg.fromEmail } : msg.fromEmail,
    to: msg.to,
    subject: msg.subject,
    text: msg.text,
    ...(msg.html ? { html: msg.html } : {}),
    // Threading headers, so the reply joins the lead's conversation in every mail client
    ...(msg.reply?.internetMessageId
      ? { inReplyTo: msg.reply.internetMessageId, references: [...msg.reply.references, msg.reply.internetMessageId] }
      : {}),
  };
}

export async function smtpSend(c: SmtpCredential, msg: OutgoingEmail): Promise<SentEmail> {
  await assertPublicHost(c.smtpHost);
  const t = transport(c);
  try {
    const info = await t.sendMail(mailOptions(msg));
    return { providerMessageId: info.messageId, threadId: null, internetMessageId: info.messageId };
  } catch (err) {
    const reason = smtpReason(err, "SMTP");
    throw new MailError(reason, reason.includes("refused the username"));
  } finally {
    t.close();
  }
}

/** The full RFC 822 message (headers + body), as the Gmail API wants it. Nothing is sent. */
export async function buildRawMessage(msg: OutgoingEmail): Promise<Buffer> {
  const t = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const info = await t.sendMail(mailOptions(msg));
  return info.message as Buffer;
}

function imapClient(c: SmtpCredential) {
  const imap = new ImapFlow({
    host: c.imapHost,
    port: c.imapPort,
    secure: c.imapPort === 993,
    auth: { user: c.username, pass: c.password },
    logger: false,
    connectionTimeout: TIMEOUT,
    greetingTimeout: TIMEOUT,
    socketTimeout: 60_000,
  });
  imap.on("error", () => undefined);
  return imap;
}

/** Headers of a new INBOX message, enough to decide whether its full source is worth fetching. */
export type ImapHeaderInfo = { uid: number; fromEmail: string; subject: string; inReplyTo: string | null; references: string[] };

/**
 * New INBOX messages since the cursor ("uidValidity:lastUid"); with no (or a stale) cursor, those since
 * `since`. `wanted` picks which ones to download in full: only messages in threads Insyder started.
 */
export async function imapFetchNew(
  c: SmtpCredential,
  cursor: string | null,
  since: Date,
  wanted: (h: ImapHeaderInfo) => boolean,
  maxMessages = 500,
): Promise<{ sources: Array<{ uid: number; source: Buffer; date: Date }>; cursor: string }> {
  await assertPublicHost(c.imapHost);
  const imap = imapClient(c);
  try {
    await imap.connect();
  } catch (err) {
    imap.close();
    throw new MailError(smtpReason(err, "IMAP"), true);
  }
  try {
    const box = await imap.mailboxOpen("INBOX", { readOnly: true });
    const validity = String(box.uidValidity);
    const [curValidity, curUid] = (cursor ?? "").split(":");
    const lastUid = curValidity === validity ? Number(curUid) || 0 : null;

    let uids: number[];
    if (lastUid !== null) {
      uids = ((await imap.search({ uid: `${lastUid + 1}:*` }, { uid: true })) || []).filter((u) => u > lastUid);
    } else {
      uids = (await imap.search({ since }, { uid: true })) || [];
    }
    uids = uids.sort((a, b) => a - b).slice(0, maxMessages);
    const maxUid = uids.length ? uids[uids.length - 1]! : (lastUid ?? Math.max(0, Number(box.uidNext) - 1));
    if (uids.length === 0) return { sources: [], cursor: `${validity}:${maxUid}` };

    const picked: number[] = [];
    for await (const msg of imap.fetch(uids, { uid: true, envelope: true, headers: ["references"] }, { uid: true })) {
      const env = msg.envelope;
      const refs = msg.headers ? [...msg.headers.toString("utf8").matchAll(/<[^<>\s]+>/g)].map((m) => m[0]) : [];
      const info: ImapHeaderInfo = {
        uid: msg.uid,
        fromEmail: (env?.from?.[0]?.address ?? "").toLowerCase(),
        subject: env?.subject ?? "",
        inReplyTo: env?.inReplyTo ?? null,
        references: refs,
      };
      if (wanted(info)) picked.push(msg.uid);
    }

    const sources: Array<{ uid: number; source: Buffer; date: Date }> = [];
    if (picked.length) {
      for await (const msg of imap.fetch(picked, { uid: true, source: true, internalDate: true }, { uid: true })) {
        if (msg.source) {
          const d = msg.internalDate;
          sources.push({ uid: msg.uid, source: msg.source, date: d instanceof Date ? d : d ? new Date(d) : new Date() });
        }
      }
    }
    return { sources, cursor: `${validity}:${maxUid}` };
  } finally {
    await imap.logout().catch(() => imap.close());
  }
}
