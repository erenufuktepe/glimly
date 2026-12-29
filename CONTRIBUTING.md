# Contributing to Glimly

You do not need a Raspberry Pi to work on the app. You need Node 22 or later and Git. The script tests and
`shellcheck` need bash (on Windows, Git Bash).

## Run it

```bash
npm ci
npm run dev:home   # a sample config, calendars, news feed and photos in dev/home
npm run dev
```

Open the address Vite prints. Add `?mode=morning`, `day`, `evening`, `windDown` or `off` to see one screen.
Settings are in `dev/home/config/glimly.yaml`; changes apply while it runs.

To use your own settings and photos, point `GLIMLY_HOME` at a folder outside the repository that holds
`config/glimly.yaml` and `photos/`:

```bash
GLIMLY_HOME=/path/to/home npm run dev             # bash
$env:GLIMLY_HOME='C:\path\to\home'; npm run dev   # PowerShell; stays set in that window
```

## Test

While you work, `npm test` (or `npm run test:watch`) runs the unit tests and `npm run test:scripts` the tests for
the Pi scripts. Before you open a pull request, the same checks as CI's verify
job must pass:

```bash
npm run format:check && npm run lint && npm run typecheck && npm test && npm run build \
  && npm run test:scripts && npm run shellcheck
```

`npm run format` and `npm run lint:fix` fix most style findings. A new config key needs its row in
[docs/config.md](docs/config.md), and a new `setup.sh` flag needs a mention in [README.md](README.md) or
[docs/install.md](docs/install.md); tests check both.

## Screenshots

The pictures in `docs/screenshots` are made from sample data. To make them again after a visible change:

```bash
npx playwright install chromium   # once
npm run screenshots
```

## Never commit personal data

The repository and its whole history are meant to be public. No real locations, calendar links, names of real
people, photos, addresses, private hostnames or paths, or tokens: in code, tests, docs or commit messages. Use
Chicago, names like Alex and Sam, and `example.com` links.

Read your diff before you push, commit messages and author details included. If something personal is already in a commit (a
file, its message or its author details), removing it in a later one is not enough: rewrite the commit before you
push.
