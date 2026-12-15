# Hootsuite-ish

Local-only multi-platform social publisher for Britt Dowling. Compose once, then publish or schedule to Instagram, TikTok, LinkedIn, X, Facebook (multi-account), and YouTube — without a cloud deploy.

**Milestone 1 live path:** Compose UI with platform constraints + LinkedIn OAuth/publish-now (text or single image), local schedule queue + in-app worker, encrypted local tokens, Setup page, and job history. Other platforms come later.

## Monorepo layout

| Path | Role |
| --- | --- |
| `apps/web` | Vite + React + TypeScript UI (`localhost`) |
| `apps/desktop` | Tauri 2 shell that loads the same UI |
| `packages/core` | Hono API, Drizzle/SQLite, secrets backend, platform adapters |
| `data/` | Local SQLite DB + encrypted secrets + media (gitignored contents) |

## Prerequisites

- **Node.js 22+**
- **pnpm** 10+ (`corepack enable` then `corepack prepare pnpm@10.33.4 --activate`, or install pnpm directly)
- **Desktop only:** [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) — recent **stable Rust** (see `rust-toolchain.toml`), plus OS webview libs. The web + API path runs without those.
- **Live LinkedIn publish:** a LinkedIn developer app (see Setup below). Optional for offline mock mode.

## Quick start (web + API)

```bash
pnpm install

# Terminal A — local API (Hono on http://127.0.0.1:8787)
pnpm dev:api

# Terminal B — Vite UI (http://127.0.0.1:5173, proxies /api → API)
pnpm dev:web
```

Or both together:

```bash
pnpm dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). **Compose** drafts caption + image and multi-selects destinations with per-platform constraint hints. **Status** shows API health. **Jobs** lists publish history. **Setup** walks through LinkedIn credentials.

## Configure LinkedIn (local credentials)

1. Create an app at [LinkedIn Developers](https://www.linkedin.com/developers/apps).
2. Add products: **Sign In with LinkedIn using OpenID Connect** and **Share on LinkedIn**.
3. Under **Auth**, add this redirect URL exactly:
   `http://127.0.0.1:8787/oauth/linkedin/callback`
4. Copy `.env.example` → `.env` at the repo root and fill:

```bash
LINKEDIN_CLIENT_ID=...
LINKEDIN_CLIENT_SECRET=...
```

5. Restart the API. The in-app **Setup** tab shows whether client id/secret are present (never displays the secret).

**Offline mock (no real LinkedIn secrets):**

```bash
HOOTSUITE_ISH_LINKEDIN_MOCK=1
```

Then Connect LinkedIn short-circuits to a mock profile and publish writes job history without calling LinkedIn.

```bash
pnpm --filter @hootsuite-ish/core verify:linkedin-mock
```

## Desktop (Tauri)

Keep the API running (`pnpm dev:api`), then:

```bash
pnpm dev:desktop
```

## Secrets / token storage

OAuth tokens must **never** sit in plain SQLite. Account rows store only a `tokenRef`.

| Mode | Backend | Location |
| --- | --- | --- |
| Web / API (default) | AES-256-GCM encrypted file vault | `data/secrets.enc` + `data/.secrets-key` |
| Desktop (planned) | OS keychain / Tauri Stronghold | Stub: set `HOOTSUITE_ISH_SECRETS_BACKEND=os-keychain` (throws until wired) |

## Platform adapters

`packages/core/src/platforms` defines a `PlatformAdapter` (OAuth start/finish + publish). LinkedIn is registered; other networks plug in the same way later. Publish-now and the future scheduler share this path.

## Useful env vars

| Variable | Default | Purpose |
| --- | --- | --- |
| `LINKEDIN_CLIENT_ID` | — | LinkedIn app client id |
| `LINKEDIN_CLIENT_SECRET` | — | LinkedIn app client secret |
| `LINKEDIN_REDIRECT_URI` | `http://127.0.0.1:<port>/oauth/linkedin/callback` | Must match LinkedIn app Auth redirect |
| `HOOTSUITE_ISH_LINKEDIN_MOCK` | off | `1` / `true` for offline mock OAuth + publish |
| `HOOTSUITE_ISH_API_PORT` | `8787` | API listen port |
| `HOOTSUITE_ISH_WEB_ORIGIN` | `http://127.0.0.1:5173` | Where OAuth success returns |
| `HOOTSUITE_ISH_DATA_DIR` | `<repo>/data` | DB + secrets + media |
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
| `pnpm --filter @hootsuite-ish/core verify:linkedin-mock` | Offline LinkedIn OAuth + publish smoke test |
| `pnpm verify:scheduler-mock` | Offline schedule queue + worker smoke test |
| `pnpm verify:media-pipeline` | Media library ingest + probe + constraint checks |

## API surface

| Route | Status |
| --- | --- |
| `GET /api/health` | Live |
| `GET /api/platforms` | Live — constraint catalog for the UI |
| `GET /api/setup` | Live — LinkedIn credential readiness |
| `GET /api/accounts` | Live — connected destinations from SQLite |
| `DELETE /api/accounts/:id` | Live — disconnect + delete secrets |
| `GET /api/jobs` | Live — publish job history |
| `GET /api/oauth/:platform/start` | LinkedIn live; others 501 |
| `GET /oauth/:platform/callback` | LinkedIn OAuth callback |
| `GET/POST /api/media` | Local media library list + ingest |
| `POST /api/media/validate` | Per-platform media constraint checks |
| `GET /api/media/constraints` | Media constraint catalog |
| `POST /api/publish` | LinkedIn live (JSON `accountIds` or form `accountId` + optional image) |
| `POST /api/schedule` | Queue a pending job for the in-app worker |
| `POST /api/scheduler/tick` | Force one worker tick (ops/tests) |

## Still follow-up plan todos

- Meta / X / YouTube / TikTok adapters
- Real ffmpeg resize/transcode (probe + constraint hooks are live)
