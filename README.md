# Hootsuite-ish

Local-only multi-platform social publisher for Britt Dowling. Compose once, then publish or schedule to Instagram, TikTok, LinkedIn, X, Facebook (multi-account), and YouTube — without a cloud deploy.

## Open on a Mac (click the icon)

1. If Node.js is not installed, install **Node.js 22** from [nodejs.org](https://nodejs.org/en/download) with the Mac installer.
2. Open the **Hootsuite-ish** folder and double-click the **Hootsuite-ish** icon.
3. If the Mac says the app can’t be opened, right-click the icon, choose **Open**, then **Open** again.
4. The first launch can take a minute while the app prepares itself. Later launches are a single click.

The app starts the UI and local API by itself. Mock mode keeps working from the existing repo-root `.env`. You can drag the icon to the Dock. Keep this `.app` inside the Hootsuite-ish folder.

**Live paths:** Compose UI with platform constraints; LinkedIn OAuth/publish-now; Meta Facebook Login with Page / Instagram Professional / optional personal destinations; TikTok, X, and YouTube adapters; local schedule queue + in-app worker; encrypted local tokens; Setup + Jobs.

## Monorepo layout

| Path | Role |
| --- | --- |
| `apps/web` | Vite + React + TypeScript UI (`localhost`) |
| `apps/desktop` | Tauri 2 shell that starts the local API and loads the same UI |
| `Hootsuite-ish.app` | Mac icon that launches the UI + API with one click |
| `packages/core` | Hono API, Drizzle/SQLite, secrets backend, platform adapters |
| `data/` | Local SQLite DB + encrypted secrets + media (gitignored contents) |

## Prerequisites

- **Node.js 22+**
- **pnpm** 10+ (`corepack enable` then `corepack prepare pnpm@10.33.4 --activate`, or install pnpm directly)
- **Desktop only:** [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) — recent **stable Rust** (see `rust-toolchain.toml`), plus OS webview libs. The web + API path runs without those.
- **Live LinkedIn / Meta publish:** developer apps (see Setup below). Optional for offline mock mode.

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

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). **Compose** drafts caption + image and multi-selects destinations with per-platform constraint hints. **Status** shows API health. **Jobs** lists publish history. **Setup** walks through LinkedIn / Meta credentials.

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

## Configure Meta (Facebook + Instagram, local credentials)

1. Create an app at [Meta for Developers](https://developers.facebook.com/apps/) with **Facebook Login**.
2. Request / enable Page + Instagram Content Publishing permissions (`pages_show_list`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, etc.).
3. Under Facebook Login → Settings, add this redirect URI exactly:
   `http://127.0.0.1:8787/oauth/facebook/callback`
4. Fill Meta keys in `.env`:

```bash
META_APP_ID=...
META_APP_SECRET=...
```

5. Restart the API. On **Setup**, use **Add Facebook account** (fresh OAuth each time for multi-login). After login, enable Page / linked IG / personal destinations.

**Personal Instagram is not supported via the API** — only Professional accounts linked to a Facebook Page.

**Offline mock (no real Meta secrets):**

```bash
HOOTSUITE_ISH_META_MOCK=1
pnpm --filter @hootsuite-ish/core verify:meta-mock
```

## Desktop (Tauri)

On a Mac, prefer the **Hootsuite-ish** icon in the project folder (see above). That launcher starts the API and UI together and reads the repo-root `.env`.

Developers can also run:

```bash
pnpm launch
```

or the Tauri shell (it starts the local API itself):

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

`packages/core/src/platforms` defines a `PlatformAdapter` (OAuth start/finish + publish). LinkedIn, Meta (Facebook/Instagram), TikTok, X, and YouTube are registered. Publish-now and the scheduler share this path.

## Useful env vars

| Variable | Default | Purpose |
| --- | --- | --- |
| `LINKEDIN_CLIENT_ID` | — | LinkedIn app client id |
| `LINKEDIN_CLIENT_SECRET` | — | LinkedIn app client secret |
| `LINKEDIN_REDIRECT_URI` | `http://127.0.0.1:<port>/oauth/linkedin/callback` | Must match LinkedIn app Auth redirect |
| `HOOTSUITE_ISH_LINKEDIN_MOCK` | off | `1` / `true` for offline mock OAuth + publish |
| `META_APP_ID` | — | Meta app id |
| `META_APP_SECRET` | — | Meta app secret |
| `META_REDIRECT_URI` | `http://127.0.0.1:<port>/oauth/facebook/callback` | Must match Meta Valid OAuth Redirect URI |
| `META_GRAPH_VERSION` | `v21.0` | Graph API version |
| `HOOTSUITE_ISH_META_MOCK` | off | `1` / `true` for offline Meta mock OAuth + publish |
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
| `pnpm launch` | Start API + UI the same way the Mac icon does |
| `pnpm dev:desktop` | Tauri dev shell (starts the local API itself) |
| `pnpm build` | Build packages + web |
| `pnpm typecheck` | TypeScript across workspaces |
| `pnpm --filter @hootsuite-ish/core verify:linkedin-mock` | Offline LinkedIn OAuth + publish smoke test |
| `pnpm --filter @hootsuite-ish/core verify:meta-mock` | Offline Meta OAuth + destination enable + FB/IG publish smoke test |
| `pnpm verify:scheduler-mock` | Offline schedule queue + worker smoke test |
| `pnpm verify:media-pipeline` | Media library ingest + probe + constraint checks |

## API surface

| Route | Status |
| --- | --- |
| `GET /api/health` | Live |
| `GET /api/platforms` | Live — constraint catalog for the UI |
| `GET /api/setup` | Live — LinkedIn / Meta / TikTok / X / YouTube credential readiness |
| `GET /api/accounts` | Live — connected destinations from SQLite |
| `DELETE /api/accounts/:id` | Live — disconnect + delete secrets |
| `GET /api/jobs` | Live — publish job history |
| `GET /api/oauth/:platform/start` | LinkedIn / Facebook / TikTok / X / YouTube live |
| `GET /oauth/:platform/callback` | Platform OAuth callbacks |
| `GET /api/meta/sessions/:id` | Meta destination session (post Facebook Login) |
| `POST /api/meta/sessions/:id/enable` | Enable selected Meta destinations |
| `GET/POST /api/media` | Local media library list + ingest |
| `POST /api/media/validate` | Per-platform media constraint checks |
| `GET /api/media/constraints` | Media constraint catalog |
| `POST /api/publish` | Live for registered adapters (JSON `accountIds` or form `accountId` + media) |
| `POST /api/schedule` | Queue a pending job for the in-app worker |
| `POST /api/scheduler/tick` | Force one worker tick (ops/tests) |

## Still follow-up plan todos

- Real ffmpeg resize/transcode (probe + constraint hooks are live)
