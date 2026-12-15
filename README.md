# Hootsuite-ish

Local-only multi-platform social publisher for Britt Dowling. Compose once, then publish or schedule to Instagram, TikTok, LinkedIn, X, Facebook (multi-account), and YouTube — without a cloud deploy.

Local Milestone 1 spine: Vite/React UI (compose + status), Hono + SQLite API, encrypted local secrets stub, and a Tauri 2 desktop shell. LinkedIn OAuth/publish adapters and the scheduler land in follow-up work.

## Monorepo layout

| Path | Role |
| --- | --- |
| `apps/web` | Vite + React + TypeScript UI (`localhost`) |
| `apps/desktop` | Tauri 2 shell that loads the same UI |
| `packages/core` | Hono API, Drizzle/SQLite schema, secrets backend |
| `data/` | Local SQLite DB + encrypted secrets (gitignored contents) |

Package names follow the plan (`apps/web`, `apps/desktop`, `packages/core`). The local API lives in `packages/core` so both web and desktop share one process/schema without a fourth app package.

## Prerequisites

- **Node.js 22+**
- **pnpm** 10+ (`corepack enable` then `corepack prepare pnpm@10.33.4 --activate`, or install pnpm directly)
- **Desktop only:** [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) — recent **stable Rust** (see `rust-toolchain.toml`), plus OS webview libs (e.g. Linux `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev`). The web + API path runs without those.

## Quick start (web + API)

```bash
pnpm install

# Terminal A — local API (Hono on http://127.0.0.1:8787)
pnpm dev:api

# Terminal B — Vite UI (http://localhost:5173, proxies /api → API)
pnpm dev:web
```

Or both together:

```bash
pnpm dev
```

Open [http://localhost:5173](http://localhost:5173). **Compose** drafts caption + image and multi-selects destinations with per-platform constraint hints (`platformConstraints`). **Status** shows `GET /api/health` (SQLite path + secrets backend).

## Desktop (Tauri)

Keep the API running (`pnpm dev:api`), then:

```bash
pnpm dev:desktop
```

Tauri starts the Vite dev server and opens a native window pointed at `http://localhost:5173`.

Production-ish bundle (requires full Tauri host deps):

```bash
pnpm build:desktop
```

## Secrets / token storage

OAuth tokens must **never** sit in plain SQLite. Account rows store only a `tokenRef`.

| Mode | Backend | Location |
| --- | --- | --- |
| Web / API (default) | AES-256-GCM encrypted file vault | `data/secrets.enc` + `data/.secrets-key` |
| Desktop (planned) | OS keychain / Tauri Stronghold | Stub: set `HOOTSUITE_ISH_SECRETS_BACKEND=os-keychain` (throws until wired) |

See `packages/core/src/secrets/index.ts` for the `SecretsBackend` interface and migration notes.

## Useful env vars

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOOTSUITE_ISH_API_PORT` | `8787` | API listen port |
| `HOOTSUITE_ISH_DATA_DIR` | `<repo>/data` | DB + secrets directory |
| `HOOTSUITE_ISH_DB_PATH` | `<data>/app.db` | SQLite file |
| `HOOTSUITE_ISH_SECRETS_BACKEND` | `file-encrypted` | `file-encrypted` or `os-keychain` |

## Scripts

| Script | What it does |
| --- | --- |
| `pnpm dev` | API + web in parallel |
| `pnpm dev:api` | Hono API only |
| `pnpm dev:web` | Vite UI only |
| `pnpm dev:desktop` | Tauri dev shell |
| `pnpm build` | Build packages + web |
| `pnpm typecheck` | TypeScript across workspaces |

## API surface (compose-related)

| Route | Status |
| --- | --- |
| `GET /api/health` | Live |
| `GET /api/platforms` | Live — constraint catalog for the UI |
| `GET /api/accounts` | Live — connected destinations from SQLite |
| `GET /api/oauth/:platform/start` | Typed stub (501) until oauth-linkedin |
| `POST /api/publish` | Validates compose payload; 501 until adapters |

## Still follow-up plan todos

- LinkedIn OAuth + publish-now
- Local scheduler worker
- Meta / X / YouTube / TikTok adapters
- Media pipeline / ffmpeg
