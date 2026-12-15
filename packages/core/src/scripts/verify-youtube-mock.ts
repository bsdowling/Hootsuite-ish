/**
 * Offline verification of YouTube OAuth + channel picker + video upload mock.
 * Run: pnpm --filter @hootsuite-ish/core verify:youtube-mock
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.js";
import { createDb } from "../db/index.js";
import { EncryptedFileSecretsBackend } from "../secrets/index.js";

process.env.HOOTSUITE_ISH_YOUTUBE_MOCK = "1";
process.env.HOOTSUITE_ISH_WEB_ORIGIN = "http://127.0.0.1:5173";

const dataDir = mkdtempSync(join(tmpdir(), "hootsuite-ish-yt-"));
process.env.HOOTSUITE_ISH_DATA_DIR = dataDir;
const dbPath = join(dataDir, "app.db");
const { db, sqlite } = createDb(dbPath);
const secrets = new EncryptedFileSecretsBackend(dataDir);
const app = createApp({ db, secrets, dbPath });

async function main(): Promise<void> {
  const setupRes = await app.request("http://127.0.0.1/api/setup");
  const setup = (await setupRes.json()) as {
    youtube: { credentialsReady: boolean; mockMode: boolean; redirectUri: string };
  };
  if (!setup.youtube.mockMode || !setup.youtube.credentialsReady) {
    throw new Error("Expected YouTube mock mode credentialsReady");
  }

  const startRes = await app.request("http://127.0.0.1/api/oauth/youtube/start");
  const start = (await startRes.json()) as { authorizationUrl: string };
  if (!startRes.ok || !start.authorizationUrl) {
    throw new Error(`OAuth start failed: ${JSON.stringify(start)}`);
  }

  const callbackRes = await app.request(start.authorizationUrl);
  if (!callbackRes.ok) {
    throw new Error(`OAuth callback unexpected status ${callbackRes.status}`);
  }
  const html = await callbackRes.text();
  const sessionMatch = html.match(/session=([a-f0-9]+)/i);
  if (!sessionMatch?.[1]) {
    throw new Error(`Expected channel picker session redirect, got: ${html.slice(0, 400)}`);
  }
  const sessionId = sessionMatch[1];

  const pendingRes = await app.request(`http://127.0.0.1/api/oauth/youtube/pending/${sessionId}`);
  const pending = (await pendingRes.json()) as {
    destinations: Array<{ id: string; displayName: string }>;
  };
  if (!pendingRes.ok || pending.destinations.length < 2) {
    throw new Error(`Expected mock channel choices, got ${JSON.stringify(pending)}`);
  }

  const chosen = pending.destinations[0]!;
  const selectRes = await app.request("http://127.0.0.1/api/oauth/youtube/select", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, destinationId: chosen.id }),
  });
  const selectBody = (await selectRes.json()) as { ok?: boolean; displayName?: string };
  if (!selectRes.ok || !selectBody.ok) {
    throw new Error(`Channel select failed: ${JSON.stringify(selectBody)}`);
  }

  const accountsRes = await app.request("http://127.0.0.1/api/accounts");
  const accountsBody = (await accountsRes.json()) as {
    accounts: Array<{ id: string; displayName: string; platform: string; accountId: string }>;
  };
  const ytAccount = accountsBody.accounts.find((a) => a.platform === "youtube");
  if (!ytAccount || ytAccount.accountId !== chosen.id) {
    throw new Error(`Expected YouTube channel account, got ${JSON.stringify(accountsBody)}`);
  }

  const videoPath = join(dataDir, "sample.mp4");
  writeFileSync(videoPath, Buffer.from("mock-mp4-bytes"));
  const videoBytes = readFileSync(videoPath);
  const form = new FormData();
  form.set("accountId", ytAccount.id);
  form.set("title", "Mock YouTube title");
  form.set("caption", "Mock YouTube description from verify script");
  form.set("video", new File([videoBytes], "sample.mp4", { type: "video/mp4" }));

  const publishRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    body: form,
  });
  const publishBody = (await publishRes.json()) as { ok?: boolean; externalPostId?: string };
  if (!publishRes.ok || !publishBody.ok) {
    throw new Error(`Video publish failed: ${JSON.stringify(publishBody)}`);
  }

  const textOnlyRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId: ytAccount.id,
      caption: "Should fail without video",
      title: "Nope",
    }),
  });
  if (textOnlyRes.ok) {
    throw new Error("Expected YouTube text-only publish to fail");
  }

  const jobsRes = await app.request("http://127.0.0.1/api/jobs");
  const jobsBody = (await jobsRes.json()) as {
    jobs: Array<{ status: string; platform: string; title?: string | null }>;
  };
  const ytPublished = jobsBody.jobs.filter(
    (j) => j.platform === "youtube" && j.status === "published",
  );
  if (ytPublished.length < 1) {
    throw new Error(`Unexpected YouTube jobs: ${JSON.stringify(jobsBody)}`);
  }

  console.log("youtube mock verify: ok");
  console.log(
    JSON.stringify(
      {
        account: ytAccount.displayName,
        channelId: ytAccount.accountId,
        externalPostId: publishBody.externalPostId,
        redirectUri: setup.youtube.redirectUri,
        channelChoices: pending.destinations.length,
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
