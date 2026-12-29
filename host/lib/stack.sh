#!/usr/bin/env bash
# The container side: folders, the starter glimly.yaml, .env for compose, the image, the timezone, and
# `docker compose up -d`. glimly.yaml is read only through the image's CLI.

GLIMLY_IMAGE=${GLIMLY_IMAGE:-ghcr.io/erenufuktepe/glimly}
# shellcheck disable=SC2034 # setup.sh checks GLIMLY_DIR against it
SAFE_PATH='^/[A-Za-z0-9._/-]+$'
# The same hook the nightly updater calls: restarts the kiosk browser so the page comes from the new container.
KIOSK_RELOAD=${KIOSK_RELOAD:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/glimly-kiosk-reload}

# The folders exist and belong to the desktop user before compose runs (Docker would create them as root).
make_dirs() {
  local dir
  for dir in "$GLIMLY_DIR"/{config,photos,cache}; do
    mkdir -p "$dir"
    [[ -O $dir && -w $dir ]] || die "$dir is not owned by $(id -un). Fix it with: sudo chown -R $(id -un): $dir"
  done
}

# write_starter_config TEMPLATE DEST: the example config, only when DEST is missing. Either way owner-only:
# it may hold private calendar links.
write_starter_config() {
  if [[ ! -e $2 ]]; then
    install -D -m 600 "$1" "$2"
    note "wrote a starter $2: edit it for your home"
  fi
  chmod 600 "$2"
}

# render_env UID GID DIR: ~/glimly/app/.env on stdout. GLIMLY_DIR is always written as an absolute path, so a
# compose run under sudo cannot read ~ as root's home.
render_env() {
  printf '# %s: rewritten on every run. See .env.example.\n' "$MANAGED"
  printf 'GLIMLY_UID=%s\nGLIMLY_GID=%s\nGLIMLY_DIR=%s\n' "$1" "$2" "$3"
}

write_env() {
  local tmp
  tmp=$(mktemp)
  render_env "$(id -u)" "$(id -g)" "$GLIMLY_DIR" >"$tmp"
  install_managed "$tmp" "$GLIMLY_DIR/app/.env" 644
  rm -f "$tmp"
}

has_image() { "$DOCKER" image inspect glimly:current >/dev/null 2>&1; }

pull_release() {
  local version=$1
  [[ $version =~ ^[A-Za-z0-9._-]+$ ]] || die "unexpected version '$version'"
  if ! "$DOCKER" pull -q "$GLIMLY_IMAGE:$version" >/dev/null; then
    die "could not pull $GLIMLY_IMAGE:$version. While the image is private, log in once by hand:
    docker login ghcr.io     (user: your GitHub name, password: a token with read:packages)
then re-run ./setup.sh"
  fi
  "$DOCKER" tag "$GLIMLY_IMAGE:$version" glimly:current
}

# A first run has no image yet, so no CLI to read `version`: start from stable, then switch if the config pins
# another release. Afterwards the nightly updater owns glimly:current.
ensure_image() {
  local plan key value version=''
  if has_image; then
    note "glimly:current is there (the nightly update keeps it current)"
    return 0
  fi
  pull_release stable
  plan=$(glimly_cli update-plan 2>/dev/null) || plan=''
  while IFS='=' read -r key value; do
    if [[ $key == version ]]; then version=$value; fi
  done <<<"$plan"
  if [[ -n $version && $version != stable ]]; then pull_release "$version"; fi
  note "pulled $GLIMLY_IMAGE:${version:-stable} as glimly:current"
}

# set_timezone ZONE: the system clock follows glimly.yaml's location.timezone (the reboot cron reads it).
set_timezone() {
  local current
  current=$(timedatectl show -p Timezone --value 2>/dev/null) || current=''
  if [[ $current == "$1" ]]; then
    note "timezone $1"
    return 0
  fi
  "$SUDO" timedatectl set-timezone "$1"
  note "timezone set to $1 (was ${current:-unknown})"
}

CURL=${CURL:-curl}
HEALTH_WAIT=${HEALTH_WAIT:-60}

listening_sockets() { ss -Hltn 'sport = :8080' 2>/dev/null; }

# The container uses the host's network: a second listener on 127.0.0.1:8080 would leave it restarting for ever.
check_port() {
  local taken='(^|[[:space:]])(127\.0\.0\.1|0\.0\.0\.0|\*|\[::\]):8080([[:space:]]|$)' sockets running
  sockets=$(listening_sockets) || return 0
  grep -Eq "$taken" <<<"$sockets" || return 0
  running=$("$DOCKER" compose -f "$GLIMLY_DIR/app/compose.yaml" ps -q --status running glimly 2>/dev/null) ||
    running=''
  [[ -n $running ]] ||
    die "something else already listens on port 8080, which Glimly needs. Stop it (sudo ss -ltnp 'sport = :8080'
shows what it is), then re-run ./setup.sh"
}

wait_for_server() {
  local deadline=$((SECONDS + HEALTH_WAIT))
  until "$CURL" -fsS -o /dev/null --max-time 2 http://127.0.0.1:8080/api/health 2>/dev/null; do
    if ((SECONDS >= deadline)); then
      warn "the server does not answer on http://127.0.0.1:8080/api/health yet; see:" \
        "docker compose -f $GLIMLY_DIR/app/compose.yaml logs glimly"
      return 0
    fi
    sleep 2
  done
}

# Starts the stack, reloads the kiosk (a no-op when no kiosk runs yet; a failed reload is only a warning) and
# waits for the server to answer.
start_stack() {
  check_port
  "$DOCKER" compose -f "$GLIMLY_DIR/app/compose.yaml" up -d || die "docker compose up failed"
  "$KIOSK_RELOAD" >/dev/null 2>&1 || warn "could not reload the kiosk page; it reloads on the next restart"
  wait_for_server
}
