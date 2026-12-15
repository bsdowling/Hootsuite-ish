import { useEffect, useState } from "react";
import { fetchHealth, type HealthResponse } from "./api";

type LoadState =
  | { status: "loading" }
  | { status: "ok"; health: HealthResponse }
  | { status: "error"; message: string };

type LinkedInAccount = {
  id: string;
  displayName: string;
};

type HomePageProps = {
  linkedInAccounts?: LinkedInAccount[];
};

export function HomePage({ linkedInAccounts = [] }: HomePageProps) {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const health = await fetchHealth();
        if (!cancelled) {
          setState({ status: "ok", health });
        }
      } catch (err) {
        if (!cancelled) {
          setState({
            status: "error",
            message: err instanceof Error ? err.message : "Unknown error",
          });
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="panel" aria-live="polite">
      <h2>Local status</h2>
      {state.status === "loading" && <p>Checking local API…</p>}
      {state.status === "error" && (
        <p className="error">
          Could not reach the API. Start it with <code>pnpm dev:api</code> (or{" "}
          <code>pnpm dev</code>). {state.message}
        </p>
      )}
      {state.status === "ok" && (
        <ul className="meta">
          <li>
            <span>Service</span>
            <strong>{state.health.service}</strong>
          </li>
          <li>
            <span>Secrets</span>
            <strong>{state.health.secretsBackend}</strong>
          </li>
          <li>
            <span>SQLite</span>
            <code>{state.health.dbPath}</code>
          </li>
          <li>
            <span>LinkedIn</span>
            <strong>
              {linkedInAccounts.length
                ? linkedInAccounts.map((a) => a.displayName).join(", ")
                : "not connected"}
            </strong>
          </li>
          <li>
            <span>Checked</span>
            <time dateTime={state.health.timestamp}>
              {new Date(state.health.timestamp).toLocaleString()}
            </time>
          </li>
        </ul>
      )}
      <p className="note">
        Use <strong>Compose</strong> to draft and publish. LinkedIn OAuth + publish-now are live;
        configure credentials under <strong>Setup</strong>. Other platforms stay stubbed until their
        adapters land.
      </p>
    </section>
  );
}
