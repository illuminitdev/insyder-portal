import { api } from "./client";

export type EmailMessage = {
  id: string;
  direction: "out" | "in";
  /** out: email · in: reply, auto_reply (out of office) or bounce */
  kind: "email" | "reply" | "auto_reply" | "bounce";
  /** out: sent → replied / bounced · in: received */
  status: "sent" | "replied" | "bounced" | "received";
  fromEmail: string;
  fromName: string | null;
  toEmail: string;
  subject: string;
  snippet: string;
  bodyText: string;
  /** Same value for every email of one conversation */
  threadKey: string;
  parentId: string | null;
  contactId: string | null;
  contactName: string | null;
  mailboxId: string | null;
  sentByName: string | null;
  /** Sent by the user from their own Gmail/Outlook in a tracked conversation */
  sentFromInbox: boolean;
  occurredAt: string;
};

export type SendEmailInput = {
  mailboxId?: string | null;
  contactId?: string | null;
  subject?: string | null;
  body?: string | null;
  /** An approved email draft: its text is what gets sent */
  draftId?: string | null;
  /** Reply in this conversation (the mailbox and recipient come from it) */
  replyToId?: string | null;
};

const path = (accountId: string, workspaceId: string) => `/v1/accounts/${accountId}/emails?workspaceId=${workspaceId}`;

export function listAccountEmails(accountId: string, workspaceId: string) {
  return api<{ messages: EmailMessage[]; canSend: boolean }>(path(accountId, workspaceId));
}

export function sendAccountEmail(accountId: string, workspaceId: string, input: SendEmailInput) {
  return api<{ message: EmailMessage }>(path(accountId, workspaceId), { method: "POST", body: JSON.stringify(input) });
}
