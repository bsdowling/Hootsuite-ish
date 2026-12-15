/**
 * Offline verification of TikTok OAuth + publish-now against the mock adapter.
 * Run: pnpm --filter @hootsuite-ish/core verify:tiktok-mock
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.js";
import { createDb } from "../db/index.js";
import { EncryptedFileSecretsBackend } from "../secrets/index.js";

process.env.HOOTSUITE_ISH_TIKTOK_MOCK = "1";
process.env.HOOTSUITE_ISH_WEB_ORIGIN = "http://127.0.0.1:5173";

const dataDir = mkdtempSync(join(tmpdir(), "hootsuite-ish-tiktok-"));
process.env.HOOTSUITE_ISH_DATA_DIR = dataDir;
const dbPath = join(dataDir, "app.db");
const { db, sqlite } = createDb(dbPath);
const secrets = new EncryptedFileSecretsBackend(dataDir);
const app = createApp({ db, secrets, dbPath });

async function main(): Promise<void> {
  const setupRes = await app.request("http://127.0.0.1/api/setup");
  const setup = (await setupRes.json()) as {
    tiktok: {
      credentialsReady: boolean;
      mockMode: boolean;
      redirectUri: string;
      notes: string[];
    };
    platforms: Array<{ platform: string }>;
  };
  if (!setup.tiktok.mockMode || !setup.tiktok.credentialsReady) {
    throw new Error("Expected TikTok mock mode credentialsReady");
  }
  if (!setup.platforms.some((p) => p.platform === "tiktok")) {
    throw new Error("TikTok adapter missing from /api/setup platforms");
  }

  const startRes = await app.request("http://127.0.0.1/api/oauth/tiktok/start");
  const start = (await startRes.json()) as { authorizationUrl: string };
  if (!startRes.ok || !start.authorizationUrl) {
    throw new Error(`OAuth start failed: ${JSON.stringify(start)}`);
  }

  const callbackRes = await app.request(start.authorizationUrl);
  if (!callbackRes.ok) {
    throw new Error(`OAuth callback unexpected status ${callbackRes.status}`);
  }

  // Second creator login should become a separate account row.
  const start2 = await app.request("http://127.0.0.1/api/oauth/tiktok/start");
  const start2Body = (await start2.json()) as { authorizationUrl: string };
  const callback2 = await app.request(start2Body.authorizationUrl);
  if (!callback2.ok) {
    throw new Error(`Second OAuth callback unexpected status ${callback2.status}`);
  }

  const accountsRes = await app.request("http://127.0.0.1/api/accounts");
  const accountsBody = (await accountsRes.json()) as {
    accounts: Array<{ id: string; displayName: string; platform: string; accountId: string }>;
  };
  const tiktokAccounts = accountsBody.accounts.filter((a) => a.platform === "tiktok");
  if (tiktokAccounts.length !== 2) {
    throw new Error(
      `Expected two TikTok creator connections, got ${JSON.stringify(accountsBody)}`,
    );
  }
  const accountId = tiktokAccounts[0]!.id;

  const textRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId,
      caption: "Text-only should fail on TikTok",
    }),
  });
  if (textRes.ok) {
    throw new Error("Expected text-only TikTok publish to fail");
  }

  const videoPath = join(dataDir, "sample.mp4");
  // Minimal non-empty payload; mock adapter does not parse video bytes.
  writeFileSync(videoPath, Buffer.from("mock-mp4-bytes"));
  const videoBytes = readFileSync(videoPath);
  const videoForm = new FormData();
  videoForm.set("accountId", accountId);
  videoForm.set("caption", "Mock TikTok video post");
  videoForm.set(
    "video",
    new File([videoBytes], "sample.mp4", { type: "video/mp4" }),
  );

  const videoRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    body: videoForm,
  });
  const videoBody = (await videoRes.json()) as { ok?: boolean; status?: string };
  if (!videoRes.ok || !videoBody.ok) {
    throw new Error(`Video publish failed: ${JSON.stringify(videoBody)}`);
  }

  const photoRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId: tiktokAccounts[1]!.id,
      caption: "Mock TikTok photo carousel",
      photoUrls: [
        "https://example.verified.domain.com/one.jpg",
        "https://example.verified.domain.com/two.jpg",
      ],
    }),
  });
  const photoBody = (await photoRes.json()) as { ok?: boolean; status?: string };
  if (!photoRes.ok || !photoBody.ok) {
    throw new Error(`Photo carousel publish failed: ${JSON.stringify(photoBody)}`);
  }

  const jobsRes = await app.request("http://127.0.0.1/api/jobs");
  const jobsBody = (await jobsRes.json()) as {
    jobs: Array<{ status: string; platform: string }>;
  };
  const published = jobsBody.jobs.filter((j) => j.status === "published");
  if (published.length < 2) {
    throw new Error(`Unexpected jobs: ${JSON.stringify(jobsBody)}`);
  }

  console.log("tiktok mock verify: ok");
  console.log(
    JSON.stringify(
      {
        creators: tiktokAccounts.map((a) => a.displayName),
        publishedJobs: published.length,
        redirectUri: setup.tiktok.redirectUri,
        notes: setup.tiktok.notes.length,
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
