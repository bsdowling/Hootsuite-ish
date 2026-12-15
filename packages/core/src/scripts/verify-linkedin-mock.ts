/**
 * Offline verification of LinkedIn OAuth + publish-now against the mock adapter.
 * Run: pnpm --filter @hootsuite-ish/core verify:linkedin-mock
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.js";
import { createDb } from "../db/index.js";
import { EncryptedFileSecretsBackend } from "../secrets/index.js";

process.env.HOOTSUITE_ISH_LINKEDIN_MOCK = "1";
process.env.HOOTSUITE_ISH_WEB_ORIGIN = "http://127.0.0.1:5173";

const dataDir = mkdtempSync(join(tmpdir(), "hootsuite-ish-linkedin-"));
process.env.HOOTSUITE_ISH_DATA_DIR = dataDir;
const dbPath = join(dataDir, "app.db");
const { db, sqlite } = createDb(dbPath);
const secrets = new EncryptedFileSecretsBackend(dataDir);
const app = createApp({ db, secrets, dbPath });

async function main(): Promise<void> {
  const setupRes = await app.request("http://127.0.0.1/api/setup");
  const setup = (await setupRes.json()) as {
    linkedin: { credentialsReady: boolean; mockMode: boolean; redirectUri: string };
  };
  if (!setup.linkedin.mockMode || !setup.linkedin.credentialsReady) {
    throw new Error("Expected mock mode credentialsReady");
  }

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
    accounts: Array<{ id: string; displayName: string; platform: string }>;
  };
  if (accountsBody.accounts.length !== 1 || accountsBody.accounts[0]?.platform !== "linkedin") {
    throw new Error(`Expected one LinkedIn account, got ${JSON.stringify(accountsBody)}`);
  }
  const accountId = accountsBody.accounts[0].id;

  const textRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId,
      caption: "Mock LinkedIn text post from verify script",
    }),
  });
  const textBody = (await textRes.json()) as { ok?: boolean; status?: string };
  if (!textRes.ok || !textBody.ok) {
    throw new Error(`Text publish failed: ${JSON.stringify(textBody)}`);
  }

  const imagePath = join(dataDir, "sample.png");
  writeFileSync(
    imagePath,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  const bytes = readFileSync(imagePath);
  const imageForm = new FormData();
  imageForm.set("accountId", accountId);
  imageForm.set("caption", "Mock LinkedIn image post");
  imageForm.set("image", new File([bytes], "sample.png", { type: "image/png" }));

  const imageRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    body: imageForm,
  });
  const imageBody = (await imageRes.json()) as { ok?: boolean; status?: string };
  if (!imageRes.ok || !imageBody.ok) {
    throw new Error(`Image publish failed: ${JSON.stringify(imageBody)}`);
  }

  const jobsRes = await app.request("http://127.0.0.1/api/jobs");
  const jobsBody = (await jobsRes.json()) as { jobs: Array<{ status: string }> };
  if (jobsBody.jobs.length < 2 || jobsBody.jobs.some((j) => j.status !== "published")) {
    throw new Error(`Unexpected jobs: ${JSON.stringify(jobsBody)}`);
  }

  console.log("linkedin mock verify: ok");
  console.log(
    JSON.stringify(
      {
        account: accountsBody.accounts[0].displayName,
        jobs: jobsBody.jobs.length,
        redirectUri: setup.linkedin.redirectUri,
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
