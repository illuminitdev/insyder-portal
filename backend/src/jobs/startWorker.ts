import {
  getBoss,
  isJobActivityRecent,
  JOB_CRM_IMPORT,
  JOB_IMPORT,
  JOB_MARKET_CREATE,
  JOB_RESEARCH,
  markJobActivity,
  notifyWorkers,
  registerWorker,
} from "./queue.js";
import { executeMarketCreation, runScheduledMarketRefreshes, type MarketCreationJobData } from "../services/markets.js";
import { handleCrmImport } from "./handlers/crmImport.js";
import { handleCsvImport } from "./handlers/csvImport.js";
import { handleResearchRun } from "./handlers/researchRun.js";
import { JOB_CRM_SYNC, type CrmSyncJob } from "./crmQueue.js";
import { handleCrmSync } from "./handlers/crmSync.js";
import { enqueueDueMonitors, handleMonitorCheck, JOB_MONITOR_CHECK, type MonitorCheckJob } from "./monitorQueue.js";
import { failStaleResearchRuns } from "./staleRuns.js";
import { handleEmailSync, JOB_EMAIL_SYNC, resumeEmailSync, type EmailSyncJob } from "./emailQueue.js";
import { msUntilNextDailyRun, parseDailyTimeUtc } from "./dailySchedule.js";
import { runDailyOpportunityRecompute } from "../services/predictiveOpportunities.js";
import { deliverDueSupplierReminders } from "../services/competitors.js";

const STALE_SWEEP_MS = 30 * 60_000;
const IDLE_POLL_SECONDS = 3 * 3600;

export type StartWorkerOptions = {
  /** Fast wake-up rate while there was job activity in the last 30 min (default 10 s) */
  activePollSeconds?: number;
  /** pg-boss poll rate when idle (default 3 h; the API wakes in-process workers when it queues a job) */
  idlePollSeconds?: number;
  /** "HH:MM" UTC time of the daily monitor run (default 03:30) */
  monitorDailyTimeUtc?: string;
};

/** Marks job activity before and after a handler, so workers stay on the fast rate while busy. */
function tracked<A extends unknown[]>(handler: (...args: A) => Promise<void>) {
  return async (...args: A) => {
    markJobActivity();
    try {
      await handler(...args);
    } finally {
      markJobActivity();
    }
  };
}

/**
 * Starts every background job queue. Runs as its own process (`npm run worker`) or inside the
 * API process when RUN_WORKER_IN_API is set (hosts without a separate worker service).
 *
 * Neon bills the time the database is awake, so when idle the worker sends no queries: pg-boss
 * polls only every `idlePollSeconds`, and queueing a job wakes the workers right away.
 */
export async function startWorker(opts: StartWorkerOptions = {}) {
  const boss = await getBoss();
  const activePollSeconds = opts.activePollSeconds ?? 10;
  const poll = { pollingIntervalSeconds: opts.idlePollSeconds ?? IDLE_POLL_SECONDS };

  await boss.createQueue(JOB_RESEARCH);
  registerWorker(
    await boss.work<{ researchRunId: string }>(
      JOB_RESEARCH,
      { includeMetadata: true, ...poll },
      tracked(async ([job]) => {
        if (!job) return;
        await handleResearchRun(job.data, {
          retryCount: job.retryCount ?? 0,
          retryLimit: job.retryLimit ?? 0,
        });
      }),
    ),
  );

  await boss.createQueue(JOB_MARKET_CREATE);
  registerWorker(
    await boss.work<MarketCreationJobData>(
      JOB_MARKET_CREATE,
      { includeMetadata: true, ...poll },
      tracked(async ([job]) => {
        if (!job) return;
        await executeMarketCreation(job.data, {
          retryCount: job.retryCount ?? 0,
          retryLimit: job.retryLimit ?? 0,
        });
      }),
    ),
  );

  await boss.createQueue(JOB_IMPORT);
  registerWorker(
    await boss.work<{ importJobId: string; csvText: string }>(
      JOB_IMPORT,
      { ...poll },
      tracked(async ([job]) => {
        if (job) await handleCsvImport(job.data);
      }),
    ),
  );

  await boss.createQueue(JOB_CRM_IMPORT);
  registerWorker(
    await boss.work<{ importJobId: string }>(
      JOB_CRM_IMPORT,
      { ...poll },
      tracked(async ([job]) => {
        if (job) await handleCrmImport(job.data);
      }),
    ),
  );

  await boss.createQueue(JOB_CRM_SYNC);
  registerWorker(
    await boss.work<CrmSyncJob>(
      JOB_CRM_SYNC,
      { ...poll },
      tracked(async ([job]) => {
        if (job) await handleCrmSync(job.data);
      }),
    ),
  );

  // Scheduled monitors: each due monitor becomes one queued job (locked per monitor, retried on outages)
  await boss.createQueue(JOB_MONITOR_CHECK);
  registerWorker(
    await boss.work<MonitorCheckJob>(
      JOB_MONITOR_CHECK,
      { includeMetadata: true, ...poll },
      tracked(async ([job]) => {
        if (job) await handleMonitorCheck(job.data, { retryCount: job.retryCount ?? 0 });
      }),
    ),
  );

  // Reply checks for outreach email. Not `tracked`: a check must not switch on fast polling,
  // or the database would never sleep while emails await replies.
  await boss.createQueue(JOB_EMAIL_SYNC, { name: JOB_EMAIL_SYNC, policy: "stately" });
  registerWorker(
    await boss.work<EmailSyncJob>(JOB_EMAIL_SYNC, { ...poll }, async ([job]) => {
      if (job) await handleEmailSync(job.data);
    }),
  );
  void resumeEmailSync()
    .then((n) => (n ? console.log(`[email-sync] resumed reply checks for ${n} mailbox(es)`) : undefined))
    .catch((err) => console.error("[email-sync] resume failed:", err));

  // Fast rate only while there was recent job activity; no database query at all when idle
  setInterval(() => {
    if (isJobActivityRecent()) notifyWorkers();
  }, activePollSeconds * 1000);

  // Research runs a worker never finished are failed so their accounts don't stay "Research running"
  const sweep = async () => {
    try {
      const r = await failStaleResearchRuns();
      if (r.runsFailed || r.accountsFreed) {
        console.log(`[stale-research] failed ${r.runsFailed} stuck run(s), freed ${r.accountsFreed} account(s)`);
      }
    } catch (err) {
      console.error("[stale-research]", err);
    }
  };
  void sweep();
  setInterval(() => {
    if (isJobActivityRecent()) void sweep();
  }, STALE_SWEEP_MS);

  const runMonitors = async () => {
    try {
      const n = await enqueueDueMonitors();
      if (n) console.log(`[monitor-scheduler] queued ${n} monitor check(s)`);
    } catch (err) {
      console.error("[monitor-scheduler]", err);
    }
  };
  const runDailyMaintenance = async () => {
    try {
      const oppRes = await runDailyOpportunityRecompute();
      if (oppRes.workspacesProcessed) {
        console.log(`[opportunity-recompute] recomputed ${oppRes.workspacesProcessed} workspace(s)`);
      }
    } catch (err) {
      console.error("[opportunity-recompute]", err);
    }
    try {
      const remRes = await deliverDueSupplierReminders();
      if (remRes.checked) {
        console.log(`[supplier-reminders] sent=${remRes.sent} cancelled=${remRes.cancelled}`);
      }
    } catch (err) {
      console.error("[supplier-reminders]", err);
    }
    try {
      const mktRes = await runScheduledMarketRefreshes();
      if (mktRes.marketsRefreshed) {
        console.log(`[market-refresh] refreshed ${mktRes.marketsRefreshed} market(s)`);
      }
    } catch (err) {
      console.error("[market-refresh]", err);
    }
  };

  // Catch-up at startup (the host may have been asleep at the daily time), then once a day
  void runMonitors();
  void deliverDueSupplierReminders().catch((err) => console.error("[supplier-reminders]", err));
  const dailyMinutes = parseDailyTimeUtc(opts.monitorDailyTimeUtc);
  const scheduleDaily = () => {
    setTimeout(async () => {
      await sweep();
      await runMonitors();
      await runDailyMaintenance();
      scheduleDaily();
    }, msUntilNextDailyRun(dailyMinutes));
  };
  scheduleDaily();

  const hhmm = `${String(Math.floor(dailyMinutes / 60)).padStart(2, "0")}:${String(dailyMinutes % 60).padStart(2, "0")}`;
  console.log(
    `Insyder worker listening for research-run, csv-import, crm-import, crm-sync, email-sync and monitor checks (monitors daily at ${hhmm} UTC)`,
  );
}
