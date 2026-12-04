"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CircleAlert, CircleCheck, Pause, Plus } from "lucide-react";
import { Card } from "../ui/Card";
import { Modal } from "../ui/Modal";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Field, FormError, inputClass } from "../ui/Field";
import { PasswordInput } from "../ui/PasswordInput";
import { MailProviderLogo } from "./MailProviderLogo";
import {
  connectSmtpMailbox,
  disconnectMailbox,
  getMailboxes,
  MAIL_PROVIDER_LABELS,
  sendMailboxTest,
  syncMailboxNow,
  startMailboxOAuth,
  updateMailbox,
  type Mailbox,
  type MailboxProvider,
  type SmtpConnectInput,
} from "../../lib/api/mailboxes";
import { formatDate } from "../../lib/utils/dates";

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const hourLabel = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;

function errorText(e: unknown, fallback: string) {
  return e instanceof Error ? e.message : fallback;
}

function StatusBadge({ status }: { status: Mailbox["status"] }) {
  if (status === "active") return <Badge tone="green">Connected</Badge>;
  if (status === "paused") return <Badge>Paused</Badge>;
  return <Badge tone="amber">Needs reconnect</Badge>;
}

/** "Mon–Fri · 09:00–17:00 · Europe/London" */
function windowSummary(m: Mailbox) {
  const days = DAY_ORDER.filter((d) => m.sendDays.includes(d));
  const weekdays = days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d));
  const dayText = days.length === 7 ? "Every day" : weekdays ? "Mon–Fri" : days.map((d) => DAY_LABELS[d]).join(", ");
  return `${dayText} · ${hourLabel(m.sendStartHour)}–${hourLabel(m.sendEndHour)} · ${m.timezone}`;
}

/* ───────────────────────── Connect with SMTP ───────────────────────── */

const EMPTY_SMTP: SmtpConnectInput = {
  email: "",
  displayName: "",
  smtpHost: "",
  smtpPort: 587,
  imapHost: "",
  imapPort: 993,
  username: "",
  password: "",
};

function SmtpModal({
  open,
  onClose,
  workspaceId,
  onConnected,
}: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  onConnected: (m: Mailbox) => void;
}) {
  const [form, setForm] = useState<SmtpConnectInput>(EMPTY_SMTP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(EMPTY_SMTP);
      setError(null);
    }
  }, [open]);

  const set = <K extends keyof SmtpConnectInput>(key: K, value: SmtpConnectInput[K]) => setForm((f) => ({ ...f, [key]: value }));
  const ready = form.email.trim() && form.smtpHost.trim() && form.imapHost.trim() && form.password;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await connectSmtpMailbox(workspaceId, {
        ...form,
        displayName: form.displayName?.trim() || null,
        username: form.username?.trim() || null,
      });
      onConnected(r.mailbox);
      onClose();
    } catch (e) {
      setError(errorText(e, "Couldn't connect the mailbox"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Connect with SMTP"
      description="For mail providers other than Google and Microsoft (e.g. Zoho, GoDaddy, your own server). SMTP sends the emails, IMAP lets Insyder see replies. Your provider's help pages list these settings."
      icon={<MailProviderLogo provider="smtp" />}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="smtp-connect-form" variant="primary" disabled={busy || !ready}>
            {busy ? "Checking…" : "Connect"}
          </Button>
        </>
      }
    >
      <form
        id="smtp-connect-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="space-y-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email address" required>
            <input
              className={inputClass}
              type="email"
              autoComplete="off"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              placeholder="sales@yourcompany.com"
            />
          </Field>
          <Field label="Sender name" hint="Shown in the From line">
            <input className={inputClass} value={form.displayName ?? ""} onChange={(e) => set("displayName", e.target.value)} placeholder="Sam Patel" />
          </Field>
          <Field label="SMTP server" required>
            <input
              className={inputClass}
              autoComplete="off"
              spellCheck={false}
              value={form.smtpHost}
              onChange={(e) => set("smtpHost", e.target.value)}
              placeholder="smtp.yourprovider.com"
            />
          </Field>
          <Field label="SMTP port" hint="587 (STARTTLS) or 465 (SSL)">
            <input className={inputClass} type="number" min={1} max={65535} value={form.smtpPort} onChange={(e) => set("smtpPort", Number(e.target.value))} />
          </Field>
          <Field label="IMAP server" required>
            <input
              className={inputClass}
              autoComplete="off"
              spellCheck={false}
              value={form.imapHost}
              onChange={(e) => set("imapHost", e.target.value)}
              placeholder="imap.yourprovider.com"
            />
          </Field>
          <Field label="IMAP port" hint="Usually 993">
            <input className={inputClass} type="number" min={1} max={65535} value={form.imapPort} onChange={(e) => set("imapPort", Number(e.target.value))} />
          </Field>
          <Field label="Username" hint="Leave empty if it's the email address">
            <input className={inputClass} autoComplete="off" spellCheck={false} value={form.username ?? ""} onChange={(e) => set("username", e.target.value)} />
          </Field>
          <Field label="Password" required hint="Many providers need an app password here">
            <PasswordInput autoComplete="new-password" value={form.password} onChange={(e) => set("password", e.target.value)} />
          </Field>
        </div>
        <p className="text-xs text-[var(--muted)]">We log in to both servers before saving. The password is stored encrypted and never shown again.</p>
        <FormError message={error} />
      </form>
    </Modal>
  );
}

/* ───────────────────────── Mailbox settings ───────────────────────── */

function SettingsModal({
  mailbox,
  onClose,
  workspaceId,
  onSaved,
}: {
  mailbox: Mailbox | null;
  onClose: () => void;
  workspaceId: string;
  onSaved: (m: Mailbox) => void;
}) {
  const [displayName, setDisplayName] = useState("");
  const [dailyLimit, setDailyLimit] = useState(40);
  const [timezone, setTimezone] = useState("UTC");
  const [start, setStart] = useState(9);
  const [end, setEnd] = useState(17);
  const [days, setDays] = useState<number[]>([]);
  const [signature, setSignature] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!mailbox) return;
    setDisplayName(mailbox.displayName ?? "");
    setDailyLimit(mailbox.dailyLimit);
    setTimezone(mailbox.timezone);
    setStart(mailbox.sendStartHour);
    setEnd(mailbox.sendEndHour);
    setDays(mailbox.sendDays);
    setSignature(mailbox.signature ?? "");
    setError(null);
  }, [mailbox]);

  const timezones = useMemo(() => {
    const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    return all.includes(timezone) ? all : [timezone, ...all];
  }, [timezone]);

  async function save() {
    if (!mailbox) return;
    setBusy(true);
    setError(null);
    try {
      const r = await updateMailbox(workspaceId, mailbox.id, {
        displayName: displayName.trim() || null,
        dailyLimit,
        timezone,
        sendStartHour: start,
        sendEndHour: end,
        sendDays: days,
        signature: signature.trim() || null,
      });
      onSaved(r.mailbox);
      onClose();
    } catch (e) {
      setError(errorText(e, "Couldn't save"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(mailbox)}
      onClose={onClose}
      size="lg"
      title="Mailbox settings"
      description={mailbox?.email}
      icon={mailbox ? <MailProviderLogo provider={mailbox.provider} /> : null}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="mailbox-settings-form" variant="primary" disabled={busy || days.length === 0 || end <= start}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <form
        id="mailbox-settings-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="space-y-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Sender name" hint="Shown in the From line">
            <input className={inputClass} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Sam Patel" />
          </Field>
          <Field
            label="Daily limit"
            hint={dailyLimit > 50 ? "Over 50 a day risks the spam folder for cold email" : "Most outreach emails sent per day. 30–50 is safe."}
          >
            <input
              className={inputClass}
              type="number"
              min={1}
              max={500}
              value={dailyLimit}
              onChange={(e) => setDailyLimit(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
            />
          </Field>
          <Field label="Timezone">
            <select className={inputClass} value={timezone} onChange={(e) => setTimezone(e.target.value)}>
              {timezones.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Send from">
              <select className={inputClass} value={start} onChange={(e) => setStart(Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Until">
              <select className={inputClass} value={end} onChange={(e) => setEnd(Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </div>

        <fieldset>
          <legend className="text-xs font-semibold text-[var(--muted)]">Sending days</legend>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {DAY_ORDER.map((d) => {
              const on = days.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setDays((cur) => (on ? cur.filter((x) => x !== d) : [...cur, d]))}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                    on
                      ? "border-transparent bg-[var(--brand)] text-[var(--on-brand)]"
                      : "border-[var(--line)] bg-white text-[var(--muted)] hover:bg-slate-50"
                  }`}
                >
                  {DAY_LABELS[d]}
                </button>
              );
            })}
          </div>
        </fieldset>

        <Field label="Signature" hint="Added under every email sent from this mailbox">
          <textarea className={`${inputClass} min-h-[96px]`} value={signature} onChange={(e) => setSignature(e.target.value)} maxLength={2000} />
        </Field>
        {end <= start ? <FormError message="The sending window must end after it starts." /> : null}
        <FormError message={error} />
      </form>
    </Modal>
  );
}

/* ───────────────────────── Test email ───────────────────────── */

function TestModal({
  mailbox,
  onClose,
  workspaceId,
  onDone,
}: {
  mailbox: Mailbox | null;
  onClose: () => void;
  workspaceId: string;
  onDone: (m: Mailbox, notice: string) => void;
}) {
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mailbox) {
      setTo(mailbox.email);
      setError(null);
    }
  }, [mailbox]);

  async function send() {
    if (!mailbox) return;
    setBusy(true);
    setError(null);
    try {
      const r = await sendMailboxTest(workspaceId, mailbox.id, to.trim() || undefined);
      if (r.error) {
        setError(r.error);
        onDone(r.mailbox, "");
      } else {
        onDone(r.mailbox, `Test email sent to ${r.sentTo}. Check that inbox (and its spam folder).`);
        onClose();
      }
    } catch (e) {
      setError(errorText(e, "Couldn't send the test email"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(mailbox)}
      onClose={onClose}
      size="sm"
      title="Send a test email"
      description={mailbox ? `From ${mailbox.email}` : undefined}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="mailbox-test-form" variant="primary" disabled={busy || !to.trim()}>
            {busy ? "Sending…" : "Send test"}
          </Button>
        </>
      }
    >
      <form
        id="mailbox-test-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        className="space-y-3"
      >
        <Field label="Send to">
          <input className={inputClass} type="email" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <FormError message={error} />
      </form>
    </Modal>
  );
}

/* ───────────────────────── The card ───────────────────────── */

/**
 * Settings → Email. Outreach is sent from the customer's own mailbox: Google or Microsoft by signing in
 * (OAuth, no password typed into Insyder), anything else with SMTP + IMAP. Several mailboxes per workspace.
 */
export function MailboxesCard({ workspaceId }: { workspaceId: string }) {
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
  const [providers, setProviders] = useState<Record<MailboxProvider, boolean>>({ google: false, microsoft: false, smtp: true });
  const [canManage, setCanManage] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [smtpOpen, setSmtpOpen] = useState(false);
  const [editing, setEditing] = useState<Mailbox | null>(null);
  const [testing, setTesting] = useState<Mailbox | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await getMailboxes(workspaceId);
      setMailboxes(r.mailboxes);
      setProviders(r.providers);
      setCanManage(r.canManage);
    } catch (e) {
      setError(errorText(e, "Couldn't load mailboxes"));
    } finally {
      setLoaded(true);
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Coming back from Google / Microsoft: show the result once, then tidy the address bar
  useEffect(() => {
    const url = new URL(window.location.href);
    const connected = url.searchParams.get("mailbox_connected");
    const failed = url.searchParams.get("mailbox_error");
    if (!connected && !failed) return;
    if (connected) setNotice(`${connected} is connected. Send a test email to check it.`);
    if (failed) setError(failed);
    url.searchParams.delete("mailbox_connected");
    url.searchParams.delete("mailbox_error");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);

  const replace = (m: Mailbox) => setMailboxes((list) => (list.some((x) => x.id === m.id) ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m]));

  async function connectOAuth(provider: "google" | "microsoft", loginHint?: string) {
    setBusy(provider);
    setError(null);
    setNotice(null);
    try {
      const { url } = await startMailboxOAuth(workspaceId, provider, window.location.pathname, loginHint);
      window.location.assign(url);
    } catch (e) {
      setError(errorText(e, "Couldn't start the sign-in"));
      setBusy(null);
    }
  }

  async function act(id: string, action: () => Promise<void>) {
    setBusy(id);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e, "Something went wrong"));
    } finally {
      setBusy(null);
    }
  }

  const options: Array<{ key: MailboxProvider; title: string; text: string }> = [
    { key: "google", title: "Google", text: "Gmail / Google Workspace. Sign in and click Allow." },
    { key: "microsoft", title: "Microsoft", text: "Outlook / Microsoft 365. Sign in and click Allow." },
    { key: "smtp", title: "Other provider", text: "Zoho, GoDaddy or your own server, with SMTP + IMAP." },
  ];

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px]">{mailboxes.length ? "Connect another mailbox" : "Connect a mailbox"}</h2>
            <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
              Outreach goes out from your own mailbox, so it passes spam checks, shows in your Sent folder, and replies come back to
              you. With Google or Microsoft you never type a password into Insyder.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {options.map((o) => {
            const available = providers[o.key];
            return (
              <div key={o.key} className="flex flex-col items-start gap-3 rounded-[12px] border border-[var(--line)] bg-white p-4">
                <MailProviderLogo provider={o.key} />
                <div>
                  <span className="text-[15px] font-semibold text-[var(--foreground)]">{o.title}</span>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">{o.text}</p>
                </div>
                {!canManage ? (
                  <span className="text-xs text-[var(--muted)]">A tenant admin can connect it</span>
                ) : !available ? (
                  <span className="rounded-full bg-[var(--chip-bg)] px-2.5 py-1 text-xs font-medium text-[var(--muted)]">Not set up on this server</span>
                ) : (
                  <Button
                    disabled={busy !== null}
                    onClick={() => (o.key === "smtp" ? setSmtpOpen(true) : void connectOAuth(o.key as "google" | "microsoft"))}
                  >
                    <Plus size={14} className="mr-1" aria-hidden />
                    {busy === o.key ? "Opening…" : o.key === "smtp" ? "Set up SMTP" : `Connect ${o.title}`}
                  </Button>
                )}
              </div>
            );
          })}
        </div>

        {notice ? (
          <p role="status" className="mt-4 text-sm font-medium text-[var(--badge-green-fg)]">
            {notice}
          </p>
        ) : null}
        <div className="mt-3">
          <FormError message={error} />
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[16px]">Connected mailboxes</h2>
          <span className="text-sm text-[var(--muted)]">{mailboxes.length}</span>
        </div>

        {!loaded ? <p className="mt-4 text-sm text-[var(--muted)]">Loading…</p> : null}
        {loaded && mailboxes.length === 0 ? (
          <p className="mt-4 text-sm text-[var(--muted)]">No mailbox yet. Connect one above to start sending outreach.</p>
        ) : null}

        <ul className="mt-4 space-y-3">
          {mailboxes.map((m) => (
            <li key={m.id} className="rounded-[12px] border border-[var(--line)] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <MailProviderLogo provider={m.provider} size={20} tile={36} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-semibold text-[var(--foreground)]">{m.email}</span>
                      <StatusBadge status={m.status} />
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--muted)]">
                      {MAIL_PROVIDER_LABELS[m.provider]}
                      {m.displayName ? ` · Sends as ${m.displayName}` : ""} · Connected {formatDate(m.connectedAt)}
                      {m.connectedByName ? ` by ${m.connectedByName}` : ""}
                    </p>
                  </div>
                </div>
                {canManage ? (
                  <div className="flex flex-wrap gap-2">
                    {m.status === "needs_reconnect" && m.provider !== "smtp" ? (
                      <Button variant="primary" disabled={busy !== null} onClick={() => void connectOAuth(m.provider as "google" | "microsoft", m.email)}>
                        Reconnect
                      </Button>
                    ) : null}
                    {m.status === "needs_reconnect" && m.provider === "smtp" ? (
                      <Button variant="primary" disabled={busy !== null} onClick={() => setSmtpOpen(true)}>
                        Reconnect
                      </Button>
                    ) : null}
                    <Button disabled={busy !== null || m.status !== "active"} onClick={() => setTesting(m)}>
                      Send test
                    </Button>
                    <Button
                      disabled={busy !== null || m.status !== "active"}
                      title="Look for replies to emails sent from this mailbox now (also runs automatically)"
                      onClick={() =>
                        void act(m.id, async () => {
                          const r = await syncMailboxNow(workspaceId, m.id);
                          replace(r.mailbox);
                          const { replies, autoReplies, bounces, skipped } = r.result;
                          setNotice(
                            skipped === "nothing sent recently"
                              ? `Nothing sent from ${m.email} in the last 30 days, so there are no replies to look for.`
                              : replies + autoReplies + bounces === 0
                                ? `No new replies for ${m.email}.`
                                : `${m.email}: ${replies} new ${replies === 1 ? "reply" : "replies"}, ${autoReplies} automatic, ${bounces} bounced.`,
                          );
                        })
                      }
                    >
                      {busy === m.id ? "Checking…" : "Check for replies"}
                    </Button>
                    <Button disabled={busy !== null} onClick={() => setEditing(m)}>
                      Settings
                    </Button>
                    {m.status !== "needs_reconnect" ? (
                      <Button
                        variant="ghost"
                        disabled={busy !== null}
                        onClick={() =>
                          void act(m.id, async () => {
                            const r = await updateMailbox(workspaceId, m.id, { paused: m.status === "active" });
                            replace(r.mailbox);
                          })
                        }
                      >
                        {m.status === "paused" ? "Resume" : "Pause"}
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      disabled={busy !== null}
                      onClick={() => {
                        if (!confirm(`Disconnect ${m.email}? Nothing more will be sent from it.`)) return;
                        void act(m.id, async () => {
                          await disconnectMailbox(workspaceId, m.id);
                          setMailboxes((list) => list.filter((x) => x.id !== m.id));
                          setNotice(`${m.email} disconnected.`);
                        });
                      }}
                    >
                      Disconnect
                    </Button>
                  </div>
                ) : null}
              </div>

              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-xs font-semibold text-[var(--muted)]">Sent today</dt>
                  <dd className="mt-0.5 text-[var(--foreground)]">
                    {m.sentToday} of {m.dailyLimit}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-[var(--muted)]">Replies checked</dt>
                  <dd className="mt-0.5 text-[var(--foreground)]">
                    {m.lastSyncedAt ? `${formatDate(m.lastSyncedAt)} ${new Date(m.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Not yet"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-[var(--muted)]">Sending window</dt>
                  <dd className="mt-0.5 text-[var(--foreground)]">{windowSummary(m)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-[var(--muted)]">Last checked</dt>
                  <dd className="mt-0.5 flex items-center gap-1.5 text-[var(--foreground)]">
                    {m.status === "active" ? (
                      <CircleCheck size={14} className="text-[var(--badge-green-fg)]" aria-hidden />
                    ) : m.status === "paused" ? (
                      <Pause size={14} className="text-[var(--muted)]" aria-hidden />
                    ) : (
                      <CircleAlert size={14} className="text-[var(--badge-amber-fg)]" aria-hidden />
                    )}
                    {m.lastCheckedAt ? formatDate(m.lastCheckedAt) : "Never"}
                  </dd>
                </div>
              </dl>
              {m.lastError && m.status !== "paused" ? (
                <p role="alert" className="mt-3 rounded-[10px] bg-[var(--badge-amber-bg)] px-4 py-3 text-sm text-[var(--badge-amber-fg)]">
                  {m.lastError}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      <SmtpModal open={smtpOpen} onClose={() => setSmtpOpen(false)} workspaceId={workspaceId} onConnected={(m) => {
        replace(m);
        setNotice(`${m.email} is connected. Send a test email to check it.`);
      }} />
      <SettingsModal mailbox={editing} onClose={() => setEditing(null)} workspaceId={workspaceId} onSaved={replace} />
      <TestModal
        mailbox={testing}
        onClose={() => setTesting(null)}
        workspaceId={workspaceId}
        onDone={(m, msg) => {
          replace(m);
          if (msg) setNotice(msg);
        }}
      />
    </div>
  );
}
