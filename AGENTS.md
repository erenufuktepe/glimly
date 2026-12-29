# AGENTS.md — Glimly

Photo frame + dashboard for a wall display (landscape). A React 19 + TypeScript + Vite 8 SPA, served by a small
Node (Fastify) server that runs on the device and reads `glimly.yaml`. Display only: no input, no router.
Work in progress.

## Commands

```bash
npm run format:check && npm run lint && npm run typecheck && npm test && npm run build \
  && npm run test:scripts && npm run shellcheck   # must pass
npm run dev:home   # writes a sample home to dev/home (git-ignored)
npm run dev        # server on $GLIMLY_HOME (default dev/home, set in dev/dev.env) + Vite, which proxies to it
npm run server     # serves dist/ and /api on 127.0.0.1:8080, reads $GLIMLY_HOME (default ~/glimly)
```

`npm run build` also bundles the server into `dist-server/` (`main.js`, `cli.js`; node_modules stay external).
`node dist-server/cli.js <update-plan|timers|display|share|timezone>` answers the host scripts from
`glimly.yaml` as `key=value` lines (exit 2 for a missing or invalid config). Env: `GLIMLY_HOME`, `HOST`
(default `127.0.0.1`), `PORT` (default `8080`).

Pin a screen with `?mode=morning|day|evening|windDown|off`.

`dev:home` dates the sample calendars and feed from today and overwrites them and the sample photos, but keeps an
existing `dev/home/config/glimly.yaml` (delete it after moving the repo: its `file:` links are absolute). A
running server picks up new calendars only at its next poll, so restart `dev`.

To run on your own data, point `GLIMLY_HOME` at a folder outside the repo:

```bash
GLIMLY_HOME=/path/to/home npm run dev           # bash
$env:GLIMLY_HOME='C:\path\to\home'; npm run dev   # PowerShell; stays set in that window
```

## Layout

- `src/app`: picks the screen for the time of day; lazy screens in an `ErrorBoundary`. `ReleaseWatcher` reloads
  the page on a new entry script or a new server `bootId` (`/api/version`), so every restart re-renders.
- `src/screens`: Morning, Day, Evening, WindDown. Day and Evening keep the photo clear except for one bar.
- `src/components`, `src/data` (one client class per source + TanStack Query hooks), `src/lib`.
- `server/`: `app.ts` routes, `main.ts` entry (stops cleanly on SIGTERM/SIGINT), `cli.ts` device CLI,
  `config/` (live-reloading config), `calendar/` (ICS), `photos/` (resized copies of a folder; HEIC decodes in a
  worker thread), `headlines/` (RSS and Atom), `update/` (the updater's rollback note).
- `shared/`: config schema and API types, used by both sides. A new config key needs its row in `docs/config.md`
  (`shared/config-docs.test.ts` checks).
- `setup.sh` + `host/`: bash run on the Pi. `setup.sh` (re-runnable) installs packages, the kiosk, the Samba
  shares and the timers. It never overwrites a whole file it did not write (header `managed by glimly setup.sh`;
  its cursor theme folder aside), but does change system settings (time zone, groups, lingering, boot target,
  autologin, screen blanking) and edits `smb.conf` and labwc's files: `docs/install.md` lists them. It stops if
  port 8080 is taken. The kiosk profile is `~/.cache/glimly-kiosk` (launcher and `glimly-kiosk-reload` must match). `glimly-update` (nightly:
  pull, retag `glimly:current`, restart the kiosk, wait for health and a render ping, roll back on failure; state
  in `$GLIMLY_DIR/cache/update/`) has its steps in `host/lib/`. The rollback target is tagged `glimly:last-good`;
  after a confirmed update it removes Glimly's own older images only (never a prune: the Pi may be shared). `GLIMLY_DIR` (default `~/glimly`) is the folder
  compose binds; the container sees it as `GLIMLY_HOME=/data`. Tested by `test/scripts/*.bats` against stubs. Add
  new bash files to the `shellcheck` script.
- `docs/`: `install.md` and `config.md`, for users.
- `dev/make-home.ts`: the sample home.

A home holds `config/glimly.yaml`, `photos/` and `cache/` (`server/paths.ts`).

## Image and releases

`Dockerfile` builds `ghcr.io/erenufuktepe/glimly` for arm64 and amd64 with `glimly-cli` on the path;
`compose.yaml` runs the local tag `glimly:current` with host networking. `ci.yml` checks pull requests.

- Tag `vX.Y.Z` (matching `package.json`'s version) → `release.yml` → `:X.Y.Z` and `:stable`, which devices
  install overnight. Push one release tag at a time.
- Push to `main` → `edge.yml` → `:edge` and `:sha-<7>`.

The repository and the image are public. Workflow steps are pinned to full commit SHAs with the version in a
comment (`uses: actions/checkout@<sha> # v7.0.1`); Dependabot proposes updates weekly. Keep new steps pinned too.

## Data flow

| Source | Client | Path | Page poll (`POLL_MS`) |
|---|---|---|---|
| settings | `SettingsClient` | `/api/settings` | 1 min |
| agenda | `CalendarClient` | `/api/agenda` | 1 min |
| headlines (only when settings turn them on) | `HeadlineClient` | `/api/headlines` | 1 min |
| photos | `PhotoClient` | `/api/photos`, files under `/photos/` | 1 min |
| Open-Meteo | `WeatherClient` | browser → api.open-meteo.com, settings' location | 15 min |
| NWS alerts (country `US` only) | `WeatherClient` | browser → api.weather.gov | 5 min |
| holidays | `HolidayClient` | browser → date.nager.at, settings' countries and region | 6 h |

Forecasts and advice thresholds are in °F and mph; `formatTemp` converts every temperature on screen to the
settings' units.

## Constraints

- No personal data in the repo or its history (read your diff, commit messages included): no real location (use Chicago, `41.88, -87.63`,
  `America/Chicago`, region `US-IL`), calendar links, names of real people, or private hosts and paths.
- English only, app text and holiday names.
- The server listens on `127.0.0.1:8080` only (`HOST` exists for the container; leave it unset). `/api/settings` never includes calendar or feed URLs.
- Every source keeps its last good result (on disk under `cache/` in the server); one failing calendar or feed
  never hides the others. Outbound fetch timeout 20 s; calendar poll 5 min, feed poll 30 min, photo rescan
  15 min.

## Release tooling

- `npm run screenshots` (`scripts/screenshots.ts`) rewrites `docs/screenshots` from the sample home; it builds
  first unless given `--no-build`, and needs `npx playwright install chromium` once.
- `scripts/readme.test.ts`: the `./setup.sh` commands in `README.md` and `docs/install.md` must match its usage
  text, and the root documents' local links must exist.
- `shared/config-template.test.ts`: the starter `glimly.yaml` loads, also with its commented examples switched on.

## Frontend conventions

- No `setState` in effects; lazy screens in an `ErrorBoundary`; no `VITE_` config; relative API paths.
- Sizes are rem: `html { font-size: min(100vw/160, 100vh/90) }`, so 1rem = 16px at 2560×1440.
- `cursor: none` on the page.
