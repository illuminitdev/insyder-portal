import { api, clearApiCache } from "./client";

export type SupportStatus = "open" | "resolved";
export type SupportTarget = "tenant" | "platform";

export type SupportTicket = {
  id: string;
  /** password_reset: sent from the login page, so nobody has checked who sent it */
  kind: "issue" | "password_reset";
  target: SupportTarget;
  status: SupportStatus;
  subject: string;
  requesterName: string;
  requesterEmail: string;
  requesterRole: string | null;
  companyName: string;
  workspaceName: string;
  forwardedAt: string | null;
  forwardedByName: string | null;
  lastMessageAt: string;
  createdAt: string;
  /** You are the one who asked */
  mine: boolean;
  unread: boolean;
};

export type SupportMessage = {
  id: string;
  side: "requester" | "tenant_admin" | "platform";
  body: string;
  createdAt: string;
  mine: boolean;
  authorName: string;
};

export type SupportInbox = { counts: { open: number; resolved: number; unread: number }; tickets: SupportTicket[] };

/** Fired after a conversation is opened or changed, so menu counts and the bell refresh straight away */
export const SUPPORT_CHANGED = "insyder:support-changed";
export function supportChanged() {
  // Opening a message marks it read on the server, so the bell's cached answer is out of date
  clearApiCache();
  window.dispatchEvent(new Event(SUPPORT_CHANGED));
}

const post = <T>(path: string, body: object = {}) => api<T>(path, { method: "POST", body: JSON.stringify(body) });

/** The same conversation calls for both inboxes: a workspace's, and the platform admin's. */
export type SupportApi = ReturnType<typeof conversations>;

function conversations(base: string, inboxPath: string) {
  return {
    inbox: (status: SupportStatus) => api<SupportInbox>(`${inboxPath}?status=${status}`),
    open: (id: string) => api<{ ticket: SupportTicket; messages: SupportMessage[] }>(`${base}/${id}`),
    reply: (id: string, message: string) => post<{ ok: true }>(`${base}/${id}/messages`, { message }),
    setStatus: (id: string, status: SupportStatus) => post<{ ok: true }>(`${base}/${id}/status`, { status }),
    resetPassword: (id: string) => post<{ email: string; tempPassword: string }>(`${base}/${id}/reset-password`),
  };
}

const workspaceBase = (workspaceId: string) => `/v1/workspaces/${workspaceId}/support`;

export const workspaceSupport = (workspaceId: string) =>
  conversations(workspaceBase(workspaceId), `${workspaceBase(workspaceId)}/inbox`);

export const platformSupport = conversations("/v1/platform/support", "/v1/platform/support");

/** My own messages, and who a new one would go to */
export function listMyTickets(workspaceId: string) {
  return api<{ goesTo: SupportTarget; tickets: SupportTicket[] }>(workspaceBase(workspaceId));
}

export function createTicket(workspaceId: string, body: { subject: string; message: string }) {
  return post<{ id: string; target: SupportTarget }>(workspaceBase(workspaceId), body);
}

/** Tenant admin: pass a member's message on to the Insyder team */
export function forwardTicket(workspaceId: string, id: string) {
  return post<{ ok: true }>(`${workspaceBase(workspaceId)}/${id}/forward`);
}

/** Login page, signed out: ask an admin for a new password. Says the same whether or not the email is known. */
export function requestPasswordHelp(email: string, note?: string) {
  return post<{ ok: true }>("/v1/auth/password-help", { email, ...(note ? { note } : {}) });
}
