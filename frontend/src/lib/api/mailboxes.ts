import { api } from "./client";

export type MailboxProvider = "google" | "microsoft" | "smtp";
export type MailboxStatus = "active" | "needs_reconnect" | "paused";

/** A connected mailbox as the browser may see it: never its tokens or password. */
export type Mailbox = {
  id: string;
  provider: MailboxProvider;
  email: string;
  displayName: string | null;
  status: MailboxStatus;
  lastError: string | null;
  lastCheckedAt: string | null;
  /** When replies were last checked */
  lastSyncedAt: string | null;
  /** Emails sent from Insyder through it since local midnight */
  sentToday: number;
  dailyLimit: number;
  timezone: string;
  sendStartHour: number;
  sendEndHour: number;
  /** 0 = Sunday … 6 = Saturday */
  sendDays: number[];
  signature: string | null;
  connectedAt: string;
  connectedByName: string | null;
};

export type MailboxSettings = Partial<
  Pick<Mailbox, "displayName" | "dailyLimit" | "timezone" | "sendStartHour" | "sendEndHour" | "sendDays" | "signature">
> & { paused?: boolean };

export type SmtpConnectInput = {
  email: string;
  displayName?: string | null;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
  username?: string | null;
  password: string;
};

export const MAIL_PROVIDER_LABELS: Record<MailboxProvider, string> = { google: "Google", microsoft: "Microsoft", smtp: "SMTP" };

const base = (workspaceId: string) => `/v1/workspaces/${workspaceId}/mailboxes`;

export function getMailboxes(workspaceId: string) {
  return api<{
    mailboxes: Mailbox[];
    providers: Record<MailboxProvider, boolean>;
    canManage: boolean;
  }>(base(workspaceId));
}

/** Returns the Google / Microsoft sign-in URL; the browser goes there and comes back to `returnTo`. */
export function startMailboxOAuth(workspaceId: string, provider: "google" | "microsoft", returnTo: string, loginHint?: string) {
  return api<{ url: string }>(`${base(workspaceId)}/oauth/start`, {
    method: "POST",
    body: JSON.stringify({ provider, returnTo, ...(loginHint ? { loginHint } : {}) }),
  });
}

export function connectSmtpMailbox(workspaceId: string, input: SmtpConnectInput) {
  return api<{ mailbox: Mailbox }>(`${base(workspaceId)}/smtp`, { method: "POST", body: JSON.stringify(input) });
}

export function updateMailbox(workspaceId: string, mailboxId: string, settings: MailboxSettings) {
  return api<{ mailbox: Mailbox }>(`${base(workspaceId)}/${mailboxId}`, { method: "PATCH", body: JSON.stringify(settings) });
}

export function sendMailboxTest(workspaceId: string, mailboxId: string, to?: string) {
  return api<{ mailbox: Mailbox; sentTo: string | null; error: string | null }>(`${base(workspaceId)}/${mailboxId}/test`, {
    method: "POST",
    body: JSON.stringify(to ? { to } : {}),
  });
}

export function disconnectMailbox(workspaceId: string, mailboxId: string) {
  return api<{ ok: true }>(`${base(workspaceId)}/${mailboxId}`, { method: "DELETE" });
}

export type SyncResult = { checked: number; replies: number; autoReplies: number; bounces: number; skipped?: string };

/** "Check for replies now" */
export function syncMailboxNow(workspaceId: string, mailboxId: string) {
  return api<{ result: SyncResult; mailbox: Mailbox }>(`${base(workspaceId)}/${mailboxId}/sync`, { method: "POST" });
}
