/**
 * Offline verification of Meta OAuth + destination enable + FB/IG publish.
 * Run: pnpm --filter @hootsuite-ish/core verify:meta-mock
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.js";
import { createDb } from "../db/index.js";
import { EncryptedFileSecretsBackend } from "../secrets/index.js";

process.env.HOOTSUITE_ISH_META_MOCK = "1";
process.env.HOOTSUITE_ISH_WEB_ORIGIN = "http://127.0.0.1:5173";

const dataDir = mkdtempSync(join(tmpdir(), "hootsuite-ish-meta-"));
process.env.HOOTSUITE_ISH_DATA_DIR = dataDir;
const dbPath = join(dataDir, "app.db");
const { db, sqlite } = createDb(dbPath);
const secrets = new EncryptedFileSecretsBackend(dataDir);
const app = createApp({ db, secrets, dbPath });

function tinyPng(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
}

async function main(): Promise<void> {
  const setupRes = await app.request("http://127.0.0.1/api/setup");
  const setup = (await setupRes.json()) as {
    meta: { credentialsReady: boolean; mockMode: boolean; redirectUri: string };
  };
  if (!setup.meta.mockMode || !setup.meta.credentialsReady) {
    throw new Error("Expected Meta mock mode credentialsReady");
  }

  const startRes = await app.request("http://127.0.0.1/api/oauth/facebook/start");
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
    throw new Error(`Could not parse Meta session from callback HTML: ${html.slice(0, 500)}`);
  }
  const sessionId = sessionMatch[1];

  const sessionRes = await app.request(`http://127.0.0.1/api/meta/sessions/${sessionId}`);
  const sessionBody = (await sessionRes.json()) as {
    destinations: Array<{ id: string; kind: string; displayName: string }>;
    personalInstagramUnsupported: boolean;
  };
  if (!sessionRes.ok || sessionBody.destinations.length < 3) {
    throw new Error(`Expected mock Page + IG + personal destinations: ${JSON.stringify(sessionBody)}`);
  }
  if (!sessionBody.personalInstagramUnsupported) {
    throw new Error("Expected personalInstagramUnsupported flag");
  }

  const enableRes = await app.request(`http://127.0.0.1/api/meta/sessions/${sessionId}/enable`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      destinationIds: sessionBody.destinations.map((d) => d.id),
    }),
  });
  const enableBody = (await enableRes.json()) as {
    ok?: boolean;
    accounts?: Array<{ id: string; platform: string; displayName: string }>;
  };
  if (!enableRes.ok || !enableBody.ok || !enableBody.accounts?.length) {
    throw new Error(`Enable destinations failed: ${JSON.stringify(enableBody)}`);
  }

  const accountsRes = await app.request("http://127.0.0.1/api/accounts");
  const accountsBody = (await accountsRes.json()) as {
    accounts: Array<{ id: string; platform: string; displayName: string; destinationKind: string }>;
  };
  const page = accountsBody.accounts.find((a) => a.destinationKind === "page");
  const ig = accountsBody.accounts.find((a) => a.destinationKind === "instagram");
  const personal = accountsBody.accounts.find((a) => a.destinationKind === "personal");
  if (!page || !ig || !personal) {
    throw new Error(`Missing destinations in accounts: ${JSON.stringify(accountsBody)}`);
  }

  const textRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId: page.id,
      caption: "Mock Facebook Page text post",
    }),
  });
  const textBody = (await textRes.json()) as { ok?: boolean };
  if (!textRes.ok || !textBody.ok) {
    throw new Error(`Page text publish failed: ${JSON.stringify(textBody)}`);
  }

  const personalRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId: personal.id,
      caption: "Mock Facebook personal text post",
    }),
  });
  const personalBody = (await personalRes.json()) as { ok?: boolean };
  if (!personalRes.ok || !personalBody.ok) {
    throw new Error(`Personal publish failed: ${JSON.stringify(personalBody)}`);
  }

  const imagePath = join(dataDir, "sample.png");
  writeFileSync(imagePath, tinyPng());
  const bytes = readFileSync(imagePath);

  const pageImageForm = new FormData();
  pageImageForm.set("accountId", page.id);
  pageImageForm.set("caption", "Mock FB Page image");
  pageImageForm.set("mediaItems", new File([bytes], "sample.png", { type: "image/png" }));
  const pageImageRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    body: pageImageForm,
  });
  const pageImageBody = (await pageImageRes.json()) as { ok?: boolean };
  if (!pageImageRes.ok || !pageImageBody.ok) {
    throw new Error(`Page image publish failed: ${JSON.stringify(pageImageBody)}`);
  }

  const carouselForm = new FormData();
  carouselForm.set("accountId", ig.id);
  carouselForm.set("caption", "Mock IG carousel");
  carouselForm.append("mediaItems", new File([bytes], "a.png", { type: "image/png" }));
  carouselForm.append("mediaItems", new File([bytes], "b.png", { type: "image/png" }));
  const carouselRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    body: carouselForm,
  });
  const carouselBody = (await carouselRes.json()) as { ok?: boolean; externalPostId?: string };
  if (!carouselRes.ok || !carouselBody.ok) {
    throw new Error(`IG carousel publish failed: ${JSON.stringify(carouselBody)}`);
  }
  if (!carouselBody.externalPostId?.includes("carousel")) {
    throw new Error(`Expected carousel mock id, got ${carouselBody.externalPostId}`);
  }

  const igTextRes = await app.request("http://127.0.0.1/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId: ig.id,
      caption: "Should fail without media",
    }),
  });
  if (igTextRes.ok) {
    throw new Error("IG text-only publish should have failed");
  }

  const igOAuthRes = await app.request("http://127.0.0.1/api/oauth/instagram/start");
  if (igOAuthRes.status !== 400) {
    throw new Error(`Expected IG OAuth to be rejected, got ${igOAuthRes.status}`);
  }

  const jobsRes = await app.request("http://127.0.0.1/api/jobs");
  const jobsBody = (await jobsRes.json()) as { jobs: Array<{ status: string }> };
  const published = jobsBody.jobs.filter((j) => j.status === "published");
  if (published.length < 4) {
    throw new Error(`Expected >=4 published jobs, got ${JSON.stringify(jobsBody)}`);
  }

  console.log("meta mock verify: ok");
  console.log(
    JSON.stringify(
      {
        destinations: accountsBody.accounts.map((a) => a.displayName),
        publishedJobs: published.length,
        redirectUri: setup.meta.redirectUri,
        igCarouselId: carouselBody.externalPostId,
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
