import { useCallback, useEffect, useState } from "react";
import { readApiJson } from "./api";
import { ComposePage } from "./ComposePage";
import { HomePage } from "./HomePage";

type View = "compose" | "home" | "jobs" | "setup";

type Account = {
  id: string;
  platform: string;
  accountId: string;
  displayName: string;
  scopes: string | null;
  status: string;
  destinationKind?: string | null;
  metaUserId?: string | null;
};

type MetaDestinationOption = {
  id: string;
  kind: "page" | "personal" | "instagram";
  platform: string;
  accountId: string;
  displayName: string;
  pageId?: string;
  igUsername?: string;
};

type JobRow = {
  id: string;
  status: string;
  attemptCount: number;
  lastError: string | null;
  errorKind?: string | null;
  externalPostId: string | null;
  scheduledAt?: string | null;
  nextAttemptAt?: string | null;
  publishedAt: string | null;
  createdAt: string;
  caption: string;
  mediaFileName: string | null;
  accountDisplayName: string;
  platform: string;
};

type SetupResponse = {
  localOnly: boolean;
  secretsBackend: string;
  dbPath: string;
  scheduler?: {
    running: boolean;
    pollIntervalMs: number | null;
    note: string;
  };
  linkedin: {
    clientIdConfigured: boolean;
    clientSecretConfigured: boolean;
    credentialsReady: boolean;
    redirectUri: string;
    mockMode: boolean;
    envVars: string[];
    products: string[];
    scopes: string[];
  };
  tiktok?: {
    clientKeyConfigured: boolean;
    clientSecretConfigured: boolean;
    credentialsReady: boolean;
    redirectUri: string;
    mockMode: boolean;
    envVars: string[];
    notes?: string[];
  };
  meta?: {
    appIdConfigured: boolean;
    appSecretConfigured: boolean;
    credentialsReady: boolean;
    redirectUri: string;
    mockMode: boolean;
    graphVersion: string;
    envVars: string[];
    products: string[];
    scopes: string[];
    notes: string[];
  };
  platforms: Array<{
    platform: string;
    displayName: string;
    capabilities: Record<string, boolean>;
  }>;
};

function readOAuthFlash(): {
  kind: "success" | "error" | "meta_select";
  message: string;
  sessionId?: string;
} | null {
  const params = new URLSearchParams(window.location.search);
  const oauth = params.get("oauth");
  if (!oauth) {
    return null;
  }
  const platform = params.get("platform") ?? "linkedin";
  const sessionId = params.get("session") ?? undefined;
  if (oauth === "meta_select" && sessionId) {
    window.history.replaceState({}, "", window.location.pathname);
    return {
      kind: "meta_select",
      message: "Choose Meta destinations to enable.",
      sessionId,
    };
  }
  if (oauth === "choose_destination") {
    const session = params.get("session");
    window.history.replaceState({}, "", window.location.pathname);
    if (platform === "youtube" && session) {
      void (async () => {
        try {
          const pending = await fetch(`/api/oauth/youtube/pending/${session}`);
          const body = await readApiJson<{
            destinations?: Array<{ id: string; displayName: string }>;
            hint?: string | null;
          }>(pending);
          const first = body.destinations?.[0];
          if (!first) {
            return;
          }
          await fetch("/api/oauth/youtube/select", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionId: session, destinationId: first.id }),
          });
        } catch {
          // Setup / Compose can reconnect if auto-select fails.
        }
      })();
      return {
        kind: "success",
        message: `Selecting ${platform} channel…`,
      };
    }
    return {
      kind: "success",
      message: `Finish ${platform} destination selection.`,
    };
  }
  const message =
    params.get("message") ??
    (oauth === "success" ? `Connected ${platform}.` : "OAuth failed.");
  window.history.replaceState({}, "", window.location.pathname);
  return { kind: oauth === "success" ? "success" : "error", message };
}

export function App() {
  const [view, setView] = useState<View>("compose");
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [setup, setSetup] = useState<SetupResponse | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [flash, setFlash] = useState<{ kind: "success" | "error"; message: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [metaSessionId, setMetaSessionId] = useState<string | null>(null);
  const [metaDestinations, setMetaDestinations] = useState<MetaDestinationOption[]>([]);
  const [metaUserName, setMetaUserName] = useState("");
  const [selectedDestinationIds, setSelectedDestinationIds] = useState<string[]>([]);
  const [metaNotes, setMetaNotes] = useState<string[]>([]);

  const linkedInAccounts = accounts.filter((a) => a.platform === "linkedin");
  const metaAccounts = accounts.filter(
    (a) => a.platform === "facebook" || a.platform === "instagram",
  );

  const refreshSideData = useCallback(async () => {
    try {
      const [accountsRes, jobsRes, setupRes] = await Promise.all([
        fetch("/api/accounts"),
        fetch("/api/jobs"),
        fetch("/api/setup"),
      ]);
      const accountsJson = await readApiJson<{ accounts: Account[] }>(accountsRes);
      const jobsJson = await readApiJson<{ jobs: JobRow[] }>(jobsRes);
      const setupJson = await readApiJson<SetupResponse>(setupRes);
      setAccounts(accountsJson.accounts);
      setJobs(jobsJson.jobs);
      setSetup(setupJson);
    } catch (err) {
      setFlash({
        kind: "error",
        message:
          err instanceof Error
            ? err.message
            : "Could not load accounts, jobs, or Setup from the local API.",
      });
    }
  }, []);

  const loadMetaSession = useCallback(async (sessionId: string) => {
    const res = await fetch(`/api/meta/sessions/${sessionId}`);
    const body = await readApiJson<{
      metaUserName?: string;
      destinations?: MetaDestinationOption[];
      notes?: string[];
      message?: string;
    }>(res);
    if (!res.ok) {
      throw new Error(body.message ?? `Meta session failed (${res.status})`);
    }
    setMetaSessionId(sessionId);
    setMetaUserName(body.metaUserName ?? "");
    setMetaDestinations(body.destinations ?? []);
    setMetaNotes(body.notes ?? []);
    setSelectedDestinationIds((body.destinations ?? []).map((d) => d.id));
    setView("setup");
  }, []);

  useEffect(() => {
    const oauthFlash = readOAuthFlash();
    if (oauthFlash?.kind === "meta_select" && oauthFlash.sessionId) {
      setFlash({ kind: "success", message: oauthFlash.message });
      void loadMetaSession(oauthFlash.sessionId).catch((err) => {
        setFlash({
          kind: "error",
          message: err instanceof Error ? err.message : "Could not load Meta destinations",
        });
        setView("setup");
      });
    } else if (oauthFlash) {
      setFlash({
        kind: oauthFlash.kind === "error" ? "error" : "success",
        message: oauthFlash.message,
      });
      setView(oauthFlash.kind === "success" ? "compose" : "setup");
    }
    void refreshSideData();
  }, [loadMetaSession, refreshSideData]);

  async function connectLinkedIn() {
    setBusy(true);
    setFlash(null);
    try {
      const res = await fetch("/api/oauth/linkedin/start");
      const body = await readApiJson<{
        ok?: boolean;
        authorizeUrl?: string;
        authorizationUrl?: string;
        message?: string;
      }>(res);
      const url = body.authorizeUrl ?? body.authorizationUrl;
      if (!res.ok || !url) {
        throw new Error(body.message ?? `OAuth start failed (${res.status})`);
      }
      window.location.href = url;
    } catch (err) {
      setFlash({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not start LinkedIn OAuth",
      });
      setBusy(false);
    }
  }

  async function addFacebookAccount() {
    setBusy(true);
    setFlash(null);
    try {
      const res = await fetch("/api/oauth/facebook/start");
      const body = await readApiJson<{
        ok?: boolean;
        authorizeUrl?: string;
        authorizationUrl?: string;
        message?: string;
      }>(res);
      const url = body.authorizeUrl ?? body.authorizationUrl;
      if (!res.ok || !url) {
        throw new Error(body.message ?? `OAuth start failed (${res.status})`);
      }
      window.location.href = url;
    } catch (err) {
      setFlash({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not start Meta OAuth",
      });
      setBusy(false);
    }
  }

  async function enableMetaDestinations() {
    if (!metaSessionId) {
      return;
    }
    setBusy(true);
    setFlash(null);
    try {
      const res = await fetch(`/api/meta/sessions/${metaSessionId}/enable`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destinationIds: selectedDestinationIds }),
      });
      const body = await readApiJson<{
        ok?: boolean;
        message?: string;
        accounts?: Array<{ displayName: string }>;
      }>(res);
      if (!res.ok || !body.ok) {
        throw new Error(body.message ?? `Enable failed (${res.status})`);
      }
      setFlash({
        kind: "success",
        message: `Enabled ${(body.accounts ?? []).map((a) => a.displayName).join(", ") || "destinations"}.`,
      });
      setMetaSessionId(null);
      setMetaDestinations([]);
      setSelectedDestinationIds([]);
      await refreshSideData();
      setView("compose");
    } catch (err) {
      setFlash({
        kind: "error",
        message: err instanceof Error ? err.message : "Could not enable destinations",
      });
    } finally {
      setBusy(false);
    }
  }

  async function disconnectAccount(id: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/accounts/${id}`, { method: "DELETE" });
      if (!res.ok) {
        throw new Error(`Disconnect failed (${res.status})`);
      }
      setFlash({ kind: "success", message: "Disconnected account." });
      await refreshSideData();
    } catch (err) {
      setFlash({
        kind: "error",
        message: err instanceof Error ? err.message : "Disconnect failed",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shell">
      <header className="hero">
        <p className="eyebrow">Local publisher</p>
        <h1>Hootsuite-ish</h1>
        <p className="lede">
          Compose once, publish or schedule to your connected accounts — LinkedIn live now; tokens
          stay on this machine.
        </p>
        <nav className="nav" aria-label="Primary">
          {(
            [
              ["compose", "Compose"],
              ["home", "Status"],
              ["jobs", "Jobs"],
              ["setup", "Setup"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={view === id ? "nav-link active" : "nav-link"}
              onClick={() => setView(id)}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      {flash && (
        <p className={flash.kind === "error" ? "flash error" : "flash success"} role="status">
          {flash.message}
        </p>
      )}

      {view === "compose" && <ComposePage />}
      {view === "home" && <HomePage linkedInAccounts={linkedInAccounts} />}

      {view === "jobs" && (
        <section className="panel">
          <h2>Job history</h2>
          <button type="button" className="linkish" onClick={() => void refreshSideData()}>
            Refresh
          </button>
          {jobs.length === 0 ? (
            <p className="note">No publish jobs yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="jobs">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Scheduled</th>
                    <th>Account</th>
                    <th>Status</th>
                    <th>Caption</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr key={job.id}>
                      <td>{new Date(job.createdAt).toLocaleString()}</td>
                      <td>
                        {job.scheduledAt
                          ? new Date(job.scheduledAt).toLocaleString()
                          : "—"}
                      </td>
                      <td>
                        {job.platform} · {job.accountDisplayName}
                      </td>
                      <td>
                        <span className={`status status-${job.status}`}>{job.status}</span>
                      </td>
                      <td>
                        {(job.caption || "(no caption)").slice(0, 80)}
                        {job.mediaFileName ? ` · ${job.mediaFileName}` : ""}
                      </td>
                      <td>
                        {job.externalPostId ? (
                          <code>{job.externalPostId}</code>
                        ) : (
                          job.lastError ?? "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {view === "setup" && (
        <section className="panel">
          <h2>Setup · LinkedIn developer app</h2>
          <p className="note">
            Fully local: create a LinkedIn app, put credentials in a gitignored <code>.env</code>{" "}
            at the repo root, restart the API. Never commit client secrets.
          </p>

          <div className="account-row">
            {linkedInAccounts.length === 0 ? (
              <p className="note">No LinkedIn profile connected yet.</p>
            ) : (
              <ul className="account-list">
                {linkedInAccounts.map((account) => (
                  <li key={account.id}>
                    <span>
                      <strong>{account.displayName}</strong>
                      <small className="muted"> {account.accountId}</small>
                    </span>
                    <button
                      type="button"
                      className="linkish"
                      disabled={busy}
                      onClick={() => void disconnectAccount(account.id)}
                    >
                      Disconnect
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void connectLinkedIn()}
            >
              {linkedInAccounts.length ? "Reconnect LinkedIn" : "Connect LinkedIn"}
            </button>
          </div>

          {setup && (
            <>
              <ul className="meta">
                <li>
                  <span>Client ID</span>
                  <strong>{setup.linkedin.clientIdConfigured ? "configured" : "missing"}</strong>
                </li>
                <li>
                  <span>Client secret</span>
                  <strong>
                    {setup.linkedin.clientSecretConfigured ? "configured" : "missing"}
                  </strong>
                </li>
                <li>
                  <span>Ready</span>
                  <strong>{setup.linkedin.credentialsReady ? "yes" : "no"}</strong>
                </li>
                <li>
                  <span>Mock mode</span>
                  <strong>{setup.linkedin.mockMode ? "on" : "off"}</strong>
                </li>
                <li>
                  <span>Redirect URI</span>
                  <code>{setup.linkedin.redirectUri}</code>
                </li>
                <li>
                  <span>Secrets</span>
                  <strong>{setup.secretsBackend}</strong>
                </li>
                <li>
                  <span>Scheduler</span>
                  <strong>
                    {setup.scheduler?.running
                      ? `running · ${setup.scheduler.pollIntervalMs ?? "?"}ms`
                      : "not running"}
                  </strong>
                </li>
              </ul>
              {setup.scheduler?.note && <p className="note">{setup.scheduler.note}</p>}

              <ol className="steps">
                <li>
                  Open{" "}
                  <a
                    href="https://www.linkedin.com/developers/apps"
                    target="_blank"
                    rel="noreferrer"
                  >
                    LinkedIn Developers
                  </a>{" "}
                  and create an app.
                </li>
                <li>Add products: {setup.linkedin.products.join("; ")}.</li>
                <li>
                  Under Auth, add redirect URL exactly:
                  <br />
                  <code>{setup.linkedin.redirectUri}</code>
                </li>
                <li>
                  Copy Client ID + Client Secret into <code>.env</code>:
                  <pre className="codeblock">{`LINKEDIN_CLIENT_ID=...
LINKEDIN_CLIENT_SECRET=...
# optional override:
# LINKEDIN_REDIRECT_URI=${setup.linkedin.redirectUri}`}</pre>
                </li>
                <li>
                  Restart <code>pnpm dev:api</code> (or <code>pnpm dev</code>), then connect from
                  Compose or this Setup tab.
                </li>
                <li>
                  Offline verification without real secrets: set{" "}
                  <code>HOOTSUITE_ISH_LINKEDIN_MOCK=1</code> in <code>.env</code>.
                </li>
              </ol>
              <p className="note">
                Requested scopes: {setup.linkedin.scopes.join(", ")}. Env keys watched:{" "}
                {setup.linkedin.envVars.join(", ")}.
              </p>

              {setup.tiktok && (
                <>
                  <h2>Setup · TikTok Login Kit</h2>
                  <ul className="meta">
                    <li>
                      <span>Client key</span>
                      <strong>
                        {setup.tiktok.clientKeyConfigured ? "configured" : "missing"}
                      </strong>
                    </li>
                    <li>
                      <span>Client secret</span>
                      <strong>
                        {setup.tiktok.clientSecretConfigured ? "configured" : "missing"}
                      </strong>
                    </li>
                    <li>
                      <span>Ready</span>
                      <strong>{setup.tiktok.credentialsReady ? "yes" : "no"}</strong>
                    </li>
                    <li>
                      <span>Mock mode</span>
                      <strong>{setup.tiktok.mockMode ? "on" : "off"}</strong>
                    </li>
                    <li>
                      <span>Redirect URI</span>
                      <code>{setup.tiktok.redirectUri}</code>
                    </li>
                  </ul>
                  {setup.tiktok.notes?.map((note) => (
                    <p key={note} className="note">
                      {note}
                    </p>
                  ))}
                </>
              )}

              {setup.meta && (
                <>
                  <h2>Setup · Meta (Facebook / Instagram)</h2>
                  <div className="account-row">
                    {metaAccounts.length === 0 ? (
                      <p className="note">No Facebook Page or Instagram destinations enabled yet.</p>
                    ) : (
                      <ul className="account-list">
                        {metaAccounts.map((account) => (
                          <li key={account.id}>
                            <span>
                              <strong>{account.displayName}</strong>
                              <small className="muted">
                                {" "}
                                {account.platform}
                                {account.destinationKind ? ` · ${account.destinationKind}` : ""}
                              </small>
                            </span>
                            <button
                              type="button"
                              className="linkish"
                              disabled={busy}
                              onClick={() => void disconnectAccount(account.id)}
                            >
                              Disconnect
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => void addFacebookAccount()}
                    >
                      Add Facebook account
                    </button>
                  </div>

                  {metaSessionId && (
                    <div className="panel nested">
                      <h3>Enable destinations{metaUserName ? ` for ${metaUserName}` : ""}</h3>
                      {metaNotes.map((note) => (
                        <p key={note} className="note">
                          {note}
                        </p>
                      ))}
                      <ul className="account-list">
                        {metaDestinations.map((dest) => {
                          const checked = selectedDestinationIds.includes(dest.id);
                          return (
                            <li key={dest.id}>
                              <label>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    setSelectedDestinationIds((current) =>
                                      checked
                                        ? current.filter((id) => id !== dest.id)
                                        : [...current, dest.id],
                                    );
                                  }}
                                />{" "}
                                <strong>{dest.displayName}</strong>
                                <small className="muted">
                                  {" "}
                                  {dest.kind}
                                  {dest.igUsername ? ` · @${dest.igUsername}` : ""}
                                </small>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                      <button
                        type="button"
                        className="primary"
                        disabled={busy || selectedDestinationIds.length === 0}
                        onClick={() => void enableMetaDestinations()}
                      >
                        Enable selected destinations
                      </button>
                    </div>
                  )}

                  <ul className="meta">
                    <li>
                      <span>App ID</span>
                      <strong>{setup.meta.appIdConfigured ? "configured" : "missing"}</strong>
                    </li>
                    <li>
                      <span>App secret</span>
                      <strong>{setup.meta.appSecretConfigured ? "configured" : "missing"}</strong>
                    </li>
                    <li>
                      <span>Ready</span>
                      <strong>{setup.meta.credentialsReady ? "yes" : "no"}</strong>
                    </li>
                    <li>
                      <span>Mock mode</span>
                      <strong>{setup.meta.mockMode ? "on" : "off"}</strong>
                    </li>
                    <li>
                      <span>Graph</span>
                      <code>{setup.meta.graphVersion}</code>
                    </li>
                    <li>
                      <span>Redirect URI</span>
                      <code>{setup.meta.redirectUri}</code>
                    </li>
                  </ul>
                  {setup.meta.notes.map((note) => (
                    <p key={note} className="note">
                      {note}
                    </p>
                  ))}
                </>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
