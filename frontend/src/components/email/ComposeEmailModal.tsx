"use client";

import { useEffect, useMemo, useState } from "react";
import { Send } from "lucide-react";
import { PortalLink as Link } from "@/components/layout/PortalLink";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/Button";
import { Field, FormError, inputClass } from "../ui/Field";
import { MailProviderLogo } from "../settings/MailProviderLogo";
import { listAccountPeople, type Contact } from "../../lib/api/contacts";
import { getMailboxes, type Mailbox } from "../../lib/api/mailboxes";
import { sendAccountEmail, type EmailMessage } from "../../lib/api/emails";

/**
 * Write and send one email from a connected mailbox:
 * - new: pick the contact, subject and text
 * - draft: an approved email draft is sent as it was approved (text not editable here)
 * - reply: answer an email in its conversation (same mailbox, same thread)
 */
export type ComposeMode =
  | { kind: "new"; contactId?: string | null }
  | { kind: "draft"; draftId: string; contactId: string | null; subject: string; body: string }
  | { kind: "reply"; to: EmailMessage };

export function ComposeEmailModal({
  open,
  onClose,
  accountId,
  workspaceId,
  mode,
  onSent,
}: {
  open: boolean;
  onClose: () => void;
  accountId: string;
  workspaceId: string;
  mode: ComposeMode;
  onSent: (m: EmailMessage) => void;
}) {
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [mailboxId, setMailboxId] = useState("");
  const [contactId, setContactId] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setLoaded(false);
    setSubject(mode.kind === "draft" ? mode.subject : mode.kind === "reply" ? `Re: ${mode.to.subject.replace(/^\s*(re:\s*)+/i, "")}` : "");
    setBody(mode.kind === "draft" ? mode.body : "");
    setContactId(mode.kind === "reply" ? "" : (mode.contactId ?? ""));
    void Promise.all([getMailboxes(workspaceId), listAccountPeople(accountId, workspaceId)])
      .then(([mb, people]) => {
        const active = mb.mailboxes.filter((m) => m.status === "active");
        setMailboxes(active);
        setMailboxId((cur) => (active.some((m) => m.id === cur) ? cur : (active[0]?.id ?? "")));
        setContacts(people.contacts);
        if (mode.kind === "new" && !mode.contactId) {
          const first = people.contacts.find((c) => c.email && !c.suppressed);
          if (first) setContactId(first.id);
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load mailboxes"))
      .finally(() => setLoaded(true));
  }, [open, mode, accountId, workspaceId]);

  const contact = contacts.find((c) => c.id === contactId) ?? null;
  const mailbox = mailboxes.find((m) => m.id === mailboxId) ?? null;
  const replyMailbox = mode.kind === "reply" ? mailboxes.find((m) => m.id === mode.to.mailboxId) ?? null : null;
  const recipient = mode.kind === "reply" ? (mode.to.direction === "in" ? mode.to.fromEmail : mode.to.toEmail) : (contact?.email ?? null);
  const atLimit = Boolean(mailbox && mailbox.sentToday >= mailbox.dailyLimit);

  const blocker = useMemo(() => {
    if (!loaded) return null;
    if (mode.kind === "reply") return replyMailbox ? null : "The mailbox this conversation was sent from isn't connected (or is paused).";
    if (mailboxes.length === 0) return "no-mailbox";
    if (!contact) return "Choose who to send to.";
    if (!contact.email) return `${contact.name} has no email address. Add one in Decision makers first.`;
    if (contact.suppressed) return `${contact.name} is on your suppression list.`;
    if (atLimit) return `${mailbox!.email} has sent its ${mailbox!.dailyLimit} emails for today.`;
    return null;
  }, [loaded, mode, replyMailbox, mailboxes.length, contact, atLimit, mailbox]);

  const canSend = loaded && !blocker && body.trim() && (mode.kind === "reply" || subject.trim());

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const r = await sendAccountEmail(
        accountId,
        workspaceId,
        mode.kind === "reply"
          ? { replyToId: mode.to.id, body }
          : mode.kind === "draft"
            ? { draftId: mode.draftId, mailboxId, contactId: contactId || null }
            : { mailboxId, contactId, subject, body },
      );
      onSent(r.message);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send the email");
    } finally {
      setBusy(false);
    }
  }

  const title = mode.kind === "reply" ? "Reply" : mode.kind === "draft" ? "Send approved draft" : "New email";

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={title}
      description={recipient ? `To ${contact?.name ? `${contact.name} · ` : ""}${recipient}` : undefined}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="compose-email-form" variant="primary" disabled={busy || !canSend}>
            <Send size={14} className="mr-1.5" aria-hidden />
            {busy ? "Sending…" : "Send"}
          </Button>
        </>
      }
    >
      {blocker === "no-mailbox" ? (
        <p className="rounded-[10px] bg-[var(--badge-amber-bg)] px-4 py-3 text-sm text-[var(--badge-amber-fg)]">
          No mailbox is connected yet. A tenant admin can connect one in{" "}
          <Link href="/settings/email" className="font-semibold underline">
            Settings → Email
          </Link>
          .
        </p>
      ) : (
        <form
          id="compose-email-form"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
          className="space-y-4"
        >
          {mode.kind === "reply" ? (
            <p className="flex items-center gap-2 text-sm text-[var(--muted)]">
              {replyMailbox ? <MailProviderLogo provider={replyMailbox.provider} size={14} tile={24} /> : null}
              From {replyMailbox?.email ?? "the original mailbox"} · in the same conversation
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="From">
                <select className={inputClass} value={mailboxId} onChange={(e) => setMailboxId(e.target.value)} disabled={!loaded}>
                  {mailboxes.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.email} ({m.sentToday}/{m.dailyLimit} today)
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="To">
                <select className={inputClass} value={contactId} onChange={(e) => setContactId(e.target.value)} disabled={!loaded}>
                  <option value="">Choose a contact…</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id} disabled={!c.email || c.suppressed}>
                      {c.name}
                      {c.title ? ` · ${c.title}` : ""}
                      {c.email ? ` · ${c.email}` : " · no email"}
                      {c.suppressed ? " · suppressed" : ""}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}

          {mode.kind !== "reply" ? (
            <Field label="Subject">
              <input
                className={inputClass}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                readOnly={mode.kind === "draft"}
                maxLength={300}
              />
            </Field>
          ) : null}
          <Field
            label="Message"
            hint={
              mode.kind === "draft"
                ? "The approved text is sent. To change it, edit the draft (it then needs approving again)."
                : "{{first_name}} is replaced with the contact's first name. Your mailbox signature is added below."
            }
          >
            <textarea
              className={`${inputClass} min-h-[220px] leading-relaxed`}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              readOnly={mode.kind === "draft"}
              maxLength={20_000}
            />
          </Field>
          {blocker && blocker !== "no-mailbox" ? <FormError message={blocker} /> : null}
          <FormError message={error} />
        </form>
      )}
    </Modal>
  );
}
