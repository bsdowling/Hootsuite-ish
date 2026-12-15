/**
 * Offline verification of X OAuth + publish-now against the mock adapter.
 * Run: pnpm --filter @hootsuite-ish/core verify:x-mock
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.js";
import { createDb } from "../db/index.js";
import { EncryptedFileSecretsBackend } from "../secrets/index.js";

process.env.HOOTSUITE_ISH_X_MOCK = "1";
process.env.HOOTSUITE_ISH_WEB_ORIGIN = "http://127.0.0.1:5173";

const dataDir = mkdtempSync(join(tmpdir(), "hootsuite-ish-x-"));
process.env.HOOTSUITE_ISH_DATA_DIR = dataDir;
const dbPath = join(dataDir, "app.db");
const { db, sqlite } = createDb(dbPath);
const secrets = new EncryptedFileSecretsBackend(dataDir);
const app = createApp({ db, secrets, dbPath });

async function main(): Promise<void> {
  const setupRes = await app.request("http://127.0.0.1/api/setup");
  const setup = (await setupRes.json()) as {
    x: { credentialsReady: boolean; mockMode: boolean; paidApiTierRequired: boolean };
  };
  if (!setup.x.mockMode || !setup.x.credentialsReady || !setup.x.paidApiTierRequired) {
    throw new Error("Expected X mock mode + paid API gate documented");
  }

  const startRes = await app.request("http://127.0.0.1/api/oauth/x/start");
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
    accounts: Array<{ id: string; displayName: string; platform: string }>;
  };
  const xAccount = accountsBody.accounts.find((a) => a.platform === "x");
  if (!xAccount) {
    throw new Error(`Expected an X account, got ${JSON.stringify(accountsBody)}`);
  }
  const accountId = xAccount.id;

  const textRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId,
      caption: "Mock X text post from verify script",
    }),
  });
  const textBody = (await textRes.json()) as { ok?: boolean };
  if (!textRes.ok || !textBody.ok) {
    throw new Error(`Text publish failed: ${JSON.stringify(textBody)}`);
  }

  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const imageForm = new FormData();
  imageForm.set("accountId", accountId);
  imageForm.set("caption", "Mock X multi-image post");
  imageForm.append("images", new File([png], "a.png", { type: "image/png" }));
  imageForm.append("images", new File([png], "b.png", { type: "image/png" }));

  const imageRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    body: imageForm,
  });
  const imageBody = (await imageRes.json()) as { ok?: boolean };
  if (!imageRes.ok || !imageBody.ok) {
    throw new Error(`Image publish failed: ${JSON.stringify(imageBody)}`);
  }

  const videoPath = join(dataDir, "sample.mp4");
  writeFileSync(videoPath, Buffer.from("mock-mp4-bytes"));
  const videoBytes = readFileSync(videoPath);
  const videoForm = new FormData();
  videoForm.set("accountId", accountId);
  videoForm.set("caption", "Mock X video post");
  videoForm.set("video", new File([videoBytes], "sample.mp4", { type: "video/mp4" }));

  const videoRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    body: videoForm,
  });
  const videoBody = (await videoRes.json()) as { ok?: boolean };
  if (!videoRes.ok || !videoBody.ok) {
    throw new Error(`Video publish failed: ${JSON.stringify(videoBody)}`);
  }

  const jobsRes = await app.request("http://127.0.0.1/api/jobs");
  const jobsBody = (await jobsRes.json()) as { jobs: Array<{ status: string; platform: string }> };
  const xJobs = jobsBody.jobs.filter((j) => j.platform === "x");
  if (xJobs.length < 3 || xJobs.some((j) => j.status !== "published")) {
    throw new Error(`Unexpected X jobs: ${JSON.stringify(jobsBody)}`);
  }

  console.log("x mock verify: ok");
  console.log(
    JSON.stringify(
      {
        account: xAccount.displayName,
        jobs: xJobs.length,
        paidApiGate: setup.x.paidApiTierRequired,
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
    sqlite.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
