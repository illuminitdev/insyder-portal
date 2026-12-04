import { getBoss, notifyWorkers } from "./queue.js";
import { lastSendAt, mailboxesWithRecentSends, syncMailbox } from "../services/emailSync.js";

export const JOB_EMAIL_SYNC = "email-sync";
export type EmailSyncJob = { mailboxId: string };

/** Reply checks: every 15 min for 2 days after a mailbox last sent, then hourly up to 14 days, then stop. */
const FAST_SECONDS = 15 * 60;
const SLOW_SECONDS = 60 * 60;
const FAST_FOR_MS = 2 * 86_400_000;
const STOP_AFTER_MS = 14 * 86_400_000;

/** Seconds until the next reply check, or null when nothing was sent recently enough to wait for. */
export function nextSyncDelay(lastSend: Date | null, now = Date.now()): number | null {
  if (!lastSend) return null;
  const age = now - lastSend.getTime();
  if (age < FAST_FOR_MS) return FAST_SECONDS;
  if (age < STOP_AFTER_MS) return SLOW_SECONDS;
  return null;
}

let queueReady = false;
async function ensureQueue() {
  const b = await getBoss();
  if (!queueReady) {
    // stately: at most one waiting and one running check per mailbox (singletonKey = mailbox id)
    await b.createQueue(JOB_EMAIL_SYNC, { name: JOB_EMAIL_SYNC, policy: "stately" });
    queueReady = true;
  }
  return b;
}

/**
 * Queue a reply check for a mailbox in `delaySeconds`. If one is already waiting, that one stands.
 * A timer then nudges in-process workers (they poll rarely when idle, so the database can sleep);
 * it does not mark general job activity, so no fast polling follows.
 */
export async function enqueueEmailSync(mailboxId: string, delaySeconds: number) {
  const b = await ensureQueue();
  await b.send(
    JOB_EMAIL_SYNC,
    { mailboxId } satisfies EmailSyncJob,
    { startAfter: delaySeconds, singletonKey: mailboxId, retryLimit: 1, retryDelay: 120, expireInMinutes: 15 },
  );
  setTimeout(() => notifyWorkers(), delaySeconds * 1000 + 3000).unref();
}

export async function handleEmailSync(job: EmailSyncJob) {
  try {
    const r = await syncMailbox(job.mailboxId);
    if (r.replies || r.bounces || r.autoReplies) {
      console.log(`[email-sync] ${job.mailboxId}: ${r.replies} repl(ies), ${r.autoReplies} auto, ${r.bounces} bounce(s)`);
    }
  } catch (err) {
    console.error(`[email-sync] ${job.mailboxId}:`, err instanceof Error ? err.message : err);
  }
  // Keep checking while replies can still be expected (also after a failed check)
  const next = nextSyncDelay(await lastSendAt(job.mailboxId));
  if (next) await enqueueEmailSync(job.mailboxId, next);
}

/** At worker start: resume reply checks for mailboxes that sent in the last 14 days. */
export async function resumeEmailSync() {
  const ids = await mailboxesWithRecentSends(new Date(Date.now() - STOP_AFTER_MS));
  for (const id of ids) await enqueueEmailSync(id, 60);
  return ids.length;
}
