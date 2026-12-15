/**
 * Offline verification of local schedule queue + worker (LinkedIn mock).
 * Run: pnpm --filter @hootsuite-ish/core verify:scheduler-mock
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createApp } from "../app.js";
import { createDb } from "../db/index.js";
import { createSchedulerWorker } from "../scheduler/worker.js";
import { EncryptedFileSecretsBackend } from "../secrets/index.js";

process.env.HOOTSUITE_ISH_LINKEDIN_MOCK = "1";
process.env.HOOTSUITE_ISH_WEB_ORIGIN = "http://127.0.0.1:5173";
process.env.HOOTSUITE_ISH_SCHEDULER_POLL_MS = "500";

const dataDir = mkdtempSync(join(tmpdir(), "hootsuite-ish-scheduler-"));
process.env.HOOTSUITE_ISH_DATA_DIR = dataDir;
const dbPath = join(dataDir, "app.db");
const { db, sqlite } = createDb(dbPath);
const secrets = new EncryptedFileSecretsBackend(dataDir);
const scheduler = createSchedulerWorker({ db, secrets, pollIntervalMs: 400 });
const app = createApp({ db, secrets, dbPath, scheduler });

async function connectMockLinkedIn(): Promise<string> {
  const startRes = await app.request("http://127.0.0.1/api/oauth/linkedin/start");
  const start = (await startRes.json()) as { authorizationUrl: string };
  if (!startRes.ok || !start.authorizationUrl) {
    throw new Error(`OAuth start failed: ${JSON.stringify(start)}`);
  }
  const callbackRes = await app.request(start.authorizationUrl);
  if (!callbackRes.ok) {
    throw new Error(`OAuth callback unexpected status ${callbackRes.status}`);
  }
  const accountsRes = await app.request("http://127.0.0.1/api/accounts");
  const accountsBody = (await accountsRes.json()) as {
    accounts: Array<{ id: string; platform: string }>;
  };
  const account = accountsBody.accounts[0];
  if (!account || account.platform !== "linkedin") {
    throw new Error(`Expected LinkedIn account, got ${JSON.stringify(accountsBody)}`);
  }
  return account.id;
}

async function waitForJobStatus(
  jobId: string,
  expected: string,
  timeoutMs = 8_000,
): Promise<Record<string, unknown>> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const jobsRes = await app.request("http://127.0.0.1/api/jobs");
    const jobsBody = (await jobsRes.json()) as {
      jobs: Array<Record<string, unknown> & { id: string; status: string }>;
    };
    const job = jobsBody.jobs.find((row) => row.id === jobId);
    if (job?.status === expected) {
      return job;
    }
    await delay(200);
  }
  throw new Error(`Timed out waiting for job ${jobId} → ${expected}`);
}

async function main(): Promise<void> {
  scheduler.start();

  const healthRes = await app.request("http://127.0.0.1/api/health");
  const health = (await healthRes.json()) as {
    scheduler?: { running?: boolean };
  };
  if (!health.scheduler?.running) {
    throw new Error("Expected scheduler running on /api/health");
  }

  const accountId = await connectMockLinkedIn();

  const dueAt = new Date(Date.now() + 1_200);
  const scheduleRes = await app.request("http://127.0.0.1/api/schedule", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId,
      caption: "Scheduled mock LinkedIn post",
      scheduledAt: dueAt.toISOString(),
    }),
  });
  const scheduleBody = (await scheduleRes.json()) as {
    ok?: boolean;
    jobId?: string;
    status?: string;
    message?: string;
  };
  if (!scheduleRes.ok || !scheduleBody.ok || !scheduleBody.jobId) {
    throw new Error(`Schedule failed: ${JSON.stringify(scheduleBody)}`);
  }
  if (scheduleBody.status !== "pending") {
    throw new Error(`Expected pending job, got ${JSON.stringify(scheduleBody)}`);
  }

  const pendingJobs = (await (
    await app.request("http://127.0.0.1/api/jobs")
  ).json()) as { jobs: Array<{ id: string; status: string }> };
  const pending = pendingJobs.jobs.find((j) => j.id === scheduleBody.jobId);
  if (pending?.status !== "pending") {
    throw new Error(`Job should be pending before due: ${JSON.stringify(pending)}`);
  }

  const published = await waitForJobStatus(scheduleBody.jobId, "published");
  if (!published.externalPostId) {
    throw new Error(`Published job missing externalPostId: ${JSON.stringify(published)}`);
  }

  // Publish-now still shares the same adapter path.
  const nowRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId,
      caption: "Immediate mock after schedule verify",
    }),
  });
  const nowBody = (await nowRes.json()) as { ok?: boolean; status?: string };
  if (!nowRes.ok || !nowBody.ok || nowBody.status !== "published") {
    throw new Error(`Publish-now failed: ${JSON.stringify(nowBody)}`);
  }

  console.log("scheduler mock verify: ok");
  console.log(
    JSON.stringify(
      {
        scheduledJobId: scheduleBody.jobId,
        scheduledExternalPostId: published.externalPostId,
        schedulerProcessed: scheduler.getStatus().processed,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    scheduler.stop();
    sqlite.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
