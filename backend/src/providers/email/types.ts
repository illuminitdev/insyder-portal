/** The message an outgoing email answers, so it lands in the same thread for both sides. */
export type ReplyTarget = {
  /** Gmail message id / Graph immutable id of the message being answered */
  providerMessageId: string;
  threadId: string | null;
  internetMessageId: string | null;
  /** Earlier Message-IDs of the thread, oldest first (for the References header) */
  references: string[];
};

/** One outgoing email, independent of the mailbox provider. */
export type OutgoingEmail = {
  fromEmail: string;
  fromName: string | null;
  to: string;
  subject: string;
  text: string;
  html?: string;
  reply?: ReplyTarget;
};

/** A message read back from a mailbox during reply sync, already parsed. */
export type FetchedMessage = {
  providerMessageId: string;
  threadId: string | null;
  internetMessageId: string | null;
  inReplyTo: string | null;
  references: string[];
  fromEmail: string;
  fromName: string | null;
  toEmail: string;
  subject: string;
  text: string;
  date: Date;
  autoReply: boolean;
  bounce: boolean;
  /** For bounces: the raw text, searched for the Message-ID of the email that failed */
  rawText?: string;
};

/** What the provider returns for a sent email; the ids let replies be matched to it later. */
export type SentEmail = {
  /** Provider's own id (Gmail message id, Graph message id, or the SMTP Message-ID) */
  providerMessageId: string;
  /** Gmail thread id or Graph conversation id; null for SMTP (threads by Message-ID instead) */
  threadId: string | null;
  /** RFC 5322 Message-ID header, when known */
  internetMessageId: string | null;
};

/** Stored (encrypted) for Google and Microsoft mailboxes. */
export type OAuthCredential = {
  refreshToken: string;
  accessToken: string;
  /** Epoch ms when the access token stops working */
  expiresAt: number;
};

/** Stored (encrypted) for SMTP mailboxes. IMAP is kept for reading replies. */
export type SmtpCredential = {
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
  username: string;
  password: string;
};

/**
 * A mailbox provider refused or failed. `reconnect` means the stored sign-in no longer works
 * (revoked, expired, password changed) and an admin must connect the mailbox again.
 */
export class MailError extends Error {
  constructor(
    message: string,
    public reconnect = false,
  ) {
    super(message);
    this.name = "MailError";
  }
}

/** Reads a provider's JSON error body into one readable line. */
export async function providerErrorText(res: Response): Promise<string> {
  const body = await res.text().catch(() => "");
  try {
    const j = JSON.parse(body) as {
      error?: string | { message?: string; code?: string };
      error_description?: string;
    };
    if (typeof j.error === "string") return j.error_description ? `${j.error}: ${j.error_description}` : j.error;
    if (j.error?.message) return j.error.message;
  } catch {
    // not JSON
  }
  return body.slice(0, 300) || `HTTP ${res.status}`;
}
