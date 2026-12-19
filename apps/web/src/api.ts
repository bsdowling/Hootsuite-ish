import type { PlatformConstraint } from "@hootsuite-ish/core/platformConstraints";
import type {
  OAuthStartResponse,
  PublishRequest,
  PublishResponse,
} from "@hootsuite-ish/core/publish";

export type AccountRow = {
  id: string;
  platform: string;
  accountId: string;
  displayName: string;
  /** Omitted from API responses — tokens stay in the secrets vault. */
  tokenRef?: string;
  scopes: string | null;
  status: string;
  destinationKind?: string | null;
  createdAt?: string | Date;
  updatedAt?: string | Date;
};

export type HealthResponse = {
  ok: boolean;
  service: string;
  secretsBackend: string;
  dbPath: string;
  timestamp: string;
};

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health");
  if (!res.ok) {
    throw new Error(`Health check failed (${res.status})`);
  }
  return readJson<HealthResponse>(res);
}

export async function fetchPlatforms(): Promise<PlatformConstraint[]> {
  const res = await fetch("/api/platforms");
  if (!res.ok) {
    throw new Error(`Failed to load platforms (${res.status})`);
  }
  const data = await readJson<{ platforms: PlatformConstraint[] }>(res);
  return data.platforms;
}

export async function fetchAccounts(): Promise<AccountRow[]> {
  const res = await fetch("/api/accounts");
  if (!res.ok) {
    throw new Error(`Failed to load accounts (${res.status})`);
  }
  const data = await readJson<{ accounts: AccountRow[] }>(res);
  return data.accounts;
}

export async function startOAuth(platform: string): Promise<OAuthStartResponse> {
  const res = await fetch(`/api/oauth/${encodeURIComponent(platform)}/start`);
  return readJson<OAuthStartResponse>(res);
}

export async function publishNow(
  body: PublishRequest,
  imageFile?: File | null,
): Promise<{
  status: number;
  body: PublishResponse;
}> {
  if (imageFile) {
    const form = new FormData();
    form.set("caption", body.caption);
    for (const id of body.accountIds) {
      form.append("accountIds", id);
    }
    form.set("image", imageFile);
    const res = await fetch("/api/publish", { method: "POST", body: form });
    return { status: res.status, body: await readJson<PublishResponse>(res) };
  }

  const res = await fetch("/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await readJson<PublishResponse>(res) };
}

export type ScheduleResponse =
  | {
      ok: true;
      jobId: string;
      postId: string;
      jobIds?: string[];
      status: "pending";
      scheduledAt: string;
      message: string;
    }
  | { ok: false; error?: string; message: string };

/** Local datetime-local value → ISO UTC for the API. */
export function localInputToIsoUtc(localValue: string): string {
  const date = new Date(localValue);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid schedule datetime");
  }
  return date.toISOString();
}

export function defaultScheduleLocalValue(minutesAhead = 2): string {
  const date = new Date(Date.now() + minutesAhead * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export async function schedulePublish(
  body: PublishRequest & { scheduledAt: string },
  imageFile?: File | null,
): Promise<{ status: number; body: ScheduleResponse }> {
  if (imageFile) {
    const form = new FormData();
    form.set("caption", body.caption);
    for (const id of body.accountIds) {
      form.append("accountIds", id);
    }
    form.set("scheduledAt", body.scheduledAt);
    form.set("image", imageFile);
    const res = await fetch("/api/schedule", { method: "POST", body: form });
    return { status: res.status, body: await readJson<ScheduleResponse>(res) };
  }

  const res = await fetch("/api/schedule", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await readJson<ScheduleResponse>(res) };
}
