import { and, asc, eq, lte } from "drizzle-orm";
import type { AppDatabase } from "../db/index.js";
import { jobs } from "../db/schema.js";
import { claimJob, executeClaimedJob } from "../publish/execute-job.js";
import type { SecretsBackend } from "../secrets/index.js";

export type SchedulerWorkerStatus = {
  running: boolean;
  pollIntervalMs: number;
  lastTickAt: string | null;
  lastProcessedJobId: string | null;
  lastError: string | null;
  ticks: number;
  processed: number;
};

export type SchedulerWorker = {
  start: () => void;
  stop: () => void;
  tick: () => Promise<number>;
  getStatus: () => SchedulerWorkerStatus;
};

const DEFAULT_POLL_MS = 5_000;

export function schedulerPollIntervalMs(): number {
  const raw = process.env.HOOTSUITE_ISH_SCHEDULER_POLL_MS;
  if (!raw) {
    return DEFAULT_POLL_MS;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n >= 500 ? n : DEFAULT_POLL_MS;
}

/**
 * In-process poll loop: due pending jobs → claim → publish adapters.
 * Machine must be awake and this process running at publish time.
 */
export function createSchedulerWorker(deps: {
  db: AppDatabase;
  secrets: SecretsBackend;
  pollIntervalMs?: number;
}): SchedulerWorker {
  const pollIntervalMs = deps.pollIntervalMs ?? schedulerPollIntervalMs();
  let timer: ReturnType<typeof setInterval> | null = null;
  let ticking = false;
  const status: SchedulerWorkerStatus = {
    running: false,
    pollIntervalMs,
    lastTickAt: null,
    lastProcessedJobId: null,
    lastError: null,
    ticks: 0,
    processed: 0,
  };

  async function findDueJobIds(now: Date): Promise<string[]> {
    const rows = await deps.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.status, "pending"), lte(jobs.nextAttemptAt, now)))
      .orderBy(asc(jobs.nextAttemptAt), asc(jobs.scheduledAt))
      .limit(10);

    return rows.map((row) => row.id);
  }

  async function tick(): Promise<number> {
    if (ticking) {
      return 0;
    }
    ticking = true;
    status.ticks += 1;
    status.lastTickAt = new Date().toISOString();
    let processed = 0;

    try {
      const dueIds = await findDueJobIds(new Date());
      for (const jobId of dueIds) {
        const claim = await claimJob(deps.db, jobId);
        if (!claim.claimed) {
          continue;
        }
        await executeClaimedJob({
          db: deps.db,
          secrets: deps.secrets,
          jobId,
        });
        status.lastProcessedJobId = jobId;
        status.processed += 1;
        processed += 1;
      }
      status.lastError = null;
    } catch (err) {
      status.lastError = err instanceof Error ? err.message : String(err);
      console.error("[hootsuite-ish] scheduler tick failed:", status.lastError);
    } finally {
      ticking = false;
    }

    return processed;
  }

  return {
    start() {
      if (timer) {
        return;
      }
      status.running = true;
      console.log(
        `[hootsuite-ish] Scheduler worker started (poll every ${pollIntervalMs}ms). Scheduled posts publish while this process is running.`,
      );
      void tick();
      timer = setInterval(() => {
        void tick();
      }, pollIntervalMs);
      // Don't keep the process alive solely for the timer in tests.
      if (typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") {
        timer.unref();
      }
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      status.running = false;
    },
    tick,
    getStatus() {
      return { ...status };
    },
  };
}
