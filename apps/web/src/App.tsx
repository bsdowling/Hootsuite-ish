import { useEffect, useState } from "react";

type HealthResponse = {
  ok: boolean;
  service: string;
  secretsBackend: string;
  dbPath: string;
  timestamp: string;
};

type LoadState =
  | { status: "loading" }
  | { status: "ok"; health: HealthResponse }
  | { status: "error"; message: string };

export function App() {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const res = await fetch("/api/health");
        if (!res.ok) {
          throw new Error(`Health check failed (${res.status})`);
        }
        const health = (await res.json()) as HealthResponse;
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
    <div className="shell">
      <header className="hero">
        <p className="eyebrow">Local publisher</p>
        <h1>Hootsuite-ish</h1>
        <p className="lede">
          Compose once, publish or schedule to your connected accounts — all on this machine.
        </p>
      </header>

      <section className="panel" aria-live="polite">
        <h2>Scaffold status</h2>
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
              <span>Checked</span>
              <time dateTime={state.health.timestamp}>
                {new Date(state.health.timestamp).toLocaleString()}
              </time>
            </li>
          </ul>
        )}
        <p className="note">
          Compose UI, LinkedIn OAuth, and scheduler are intentionally not in this scaffold —
          they land in follow-up todos.
        </p>
      </section>
    </div>
  );
}
