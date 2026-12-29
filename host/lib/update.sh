#!/usr/bin/env bash
# The nightly updater's steps, sourced by host/glimly-update.
# Pulls the release glimly.yaml asks for, retags it as glimly:current, restarts, and waits for /api/health and a
# render ping newer than the restart. If that never comes, it retags the last good image and remembers the bad one.
# A rollback that could not finish is picked up again the next night before anything else.
# A confirmed update then removes Glimly's own older images; nothing else on the machine is touched.
# Logs hold image ids, tags and versions only: never tokens, calendar URLs or docker output.

DOCKER=${DOCKER:-docker}
CURL=${CURL:-curl}
# The same folder compose binds (GLIMLY_HOME is the path inside the container).
GLIMLY_DIR=${GLIMLY_DIR:-$HOME/glimly}
GLIMLY_IMAGE=${GLIMLY_IMAGE:-ghcr.io/erenufuktepe/glimly}
WAIT_SECONDS=${WAIT_SECONDS:-600}
POLL_SECONDS=${POLL_SECONDS:-10}
# Restarts the kiosk browser after each container change: a page left on a broken release's frontend may have no
# release watcher to reload it, so the next good release would never render.
KIOSK_RELOAD=${KIOSK_RELOAD:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/glimly-kiosk-reload}

LOCAL_TAG=glimly:current
# The rollback target keeps a tag of its own, so `docker image prune` cannot take it.
LAST_GOOD_TAG=glimly:last-good
# The label CI puts on every Glimly image.
SOURCE_LABEL=org.opencontainers.image.source=https://github.com/erenufuktepe/glimly
SERVER=http://127.0.0.1:8080
STATE_DIR=$GLIMLY_DIR/cache/update
ID_PATTERN='^sha256:[0-9a-f]+$'
VERSION_PATTERN='^[A-Za-z0-9._-]+$'

now_iso() { date -u +%FT%TZ; }

log() { printf '%s %s\n' "$(now_iso)" "$*" | tee -a "$STATE_DIR/update.log"; }

# Prints the image id a tag points at, or nothing.
image_id() {
  local id
  id=$("$DOCKER" image inspect -f '{{.Id}}' "$1" 2>/dev/null) || return 0
  [[ $id =~ $ID_PATTERN ]] && printf '%s' "$id"
  return 0
}

# Prints a name for image $1 in the rollback note: its release label, else $2, else the start of its id.
image_label() {
  local label id=${1#sha256:}
  label=$("$DOCKER" image inspect -f '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$1" \
    2>/dev/null) || label=''
  [[ $label =~ $VERSION_PATTERN ]] || label=${2:-${id:0:12}}
  printf '%s' "$label"
}

is_bad() { [[ -n $1 && -f $STATE_DIR/bad ]] && grep -qxF "$1" "$STATE_DIR/bad"; }

# An image glimly:current was left on without ever starting: not confirmed, and no rollback target.
is_unproven() { [[ -n $1 && -f $STATE_DIR/unproven && $(<"$STATE_DIR/unproven") == "$1" ]]; }

save_last_good() {
  printf '%s\n' "$1" >"$STATE_DIR/last-good"
  "$DOCKER" tag "$1" "$LAST_GOOD_TAG" >/dev/null 2>&1 || log "could not tag $1 as $LAST_GOOD_TAG; carrying on"
}

# Removes image $1 unless a container uses it or it has a name outside Glimly's repository. Never forced.
remove_image() {
  local id=$1 users refs ref tags=()
  users=$("$DOCKER" ps -aq --filter "ancestor=$id" 2>/dev/null) || return 0
  [[ -z $users ]] || return 0
  refs=$("$DOCKER" image inspect -f '{{range .RepoTags}}{{println .}}{{end}}{{range .RepoDigests}}{{println .}}{{end}}' \
    "$id" 2>/dev/null) || return 0
  while IFS= read -r ref; do
    case $ref in
      '') ;;
      "$GLIMLY_IMAGE@"*) ;;
      "$GLIMLY_IMAGE:"*) tags+=("$ref") ;;
      *) return 0 ;;
    esac
  done <<<"$refs"
  # An id with several tags cannot be removed by id without -f: remove its tags instead.
  ((${#tags[@]})) || tags=("$id")
  if "$DOCKER" rmi "${tags[@]}" >/dev/null 2>&1; then
    log "removed old image $id"
  else
    log "could not remove old image $id"
  fi
}

# Frees the SD card of Glimly's older images, keeping glimly:current and the rollback target. Never a prune.
remove_old_images() {
  local current keep id ids
  current=$(image_id "$LOCAL_TAG")
  [[ -n $current ]] || return 0
  keep=" $current $(image_id "$LAST_GOOD_TAG") "
  [[ -f $STATE_DIR/last-good ]] && keep+="$(<"$STATE_DIR/last-good") "
  ids=$({
    "$DOCKER" image ls -q --no-trunc "$GLIMLY_IMAGE"
    "$DOCKER" image ls -q --no-trunc --filter "label=$SOURCE_LABEL"
  } 2>/dev/null | sort -u) || return 0
  for id in $ids; do
    [[ $id =~ $ID_PATTERN && $keep != *" $id "* ]] || continue
    remove_image "$id"
  done
}

reload_kiosk() {
  local rc=0
  "$KIOSK_RELOAD" >/dev/null 2>&1 || rc=$?
  ((rc == 0)) || log "kiosk reload failed (exit $rc); carrying on"
  return 0
}

# Starts the container on whatever glimly:current is now, then reloads the kiosk so the page comes from it.
restart() {
  "$DOCKER" compose -f "$GLIMLY_DIR/app/compose.yaml" up -d glimly >/dev/null 2>&1 || return 1
  reload_kiosk
}

write_status() {
  printf '{"rolledBack":"%s","at":"%s"}\n' "$1" "$(now_iso)" >"$STATE_DIR/status.json.tmp" &&
    mv -f "$STATE_DIR/status.json.tmp" "$STATE_DIR/status.json"
}

# Asks the running image's CLI what to run. Sets PLAN_UPDATES and PLAN_VERSION; the output is data, never sourced.
read_plan() {
  local out key value
  PLAN_UPDATES='' PLAN_VERSION=''
  out=$("$DOCKER" run --rm --user "$(id -u):$(id -g)" -v "$GLIMLY_DIR/config:/data/config:ro" \
    "$LOCAL_TAG" glimly-cli update-plan 2>/dev/null) || return
  while IFS='=' read -r key value; do
    case $key in
      updates) PLAN_UPDATES=$value ;;
      version) PLAN_VERSION=$value ;;
    esac
  done <<<"$out"
}

# True once the server answers health 200 and the page has rendered at or after $1 (second precision).
came_up_since() {
  local started=$1 code body at
  code=$("$CURL" -sS -o /dev/null -w '%{http_code}' --max-time 5 "$SERVER/api/health" 2>/dev/null) || return 1
  [[ $code == 200 ]] || return 1
  body=$("$CURL" -fsS --max-time 5 "$SERVER/api/rendered" 2>/dev/null) || return 1
  [[ $body =~ \"at\"[[:space:]]*:[[:space:]]*\"([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}) ]] || return 1
  at=${BASH_REMATCH[1]}
  [[ ! $at < ${started:0:19} ]]
}

wait_until_up() {
  local started=$1 deadline=$((SECONDS + WAIT_SECONDS))
  while true; do
    came_up_since "$started" && return 0
    ((SECONDS >= deadline)) && return 1
    sleep "$POLL_SECONDS"
  done
}

# Puts the last good image back and notes the failed release ($1). Returns non-zero if it can't. When only the
# restart fails, glimly:current is already right: rollback-pending makes the next run restart first.
roll_back() {
  local label=$1 last_good=''
  [[ -f $STATE_DIR/last-good ]] && last_good=$(<"$STATE_DIR/last-good")
  if [[ ! $last_good =~ $ID_PATTERN ]] || is_bad "$last_good"; then
    log "ROLLBACK FAILED: no usable last good image; $LOCAL_TAG is still the failed image"
    return 1
  fi
  if ! "$DOCKER" tag "$last_good" "$LOCAL_TAG" >/dev/null 2>&1; then
    log "ROLLBACK FAILED: could not tag $last_good as $LOCAL_TAG; $LOCAL_TAG is still the failed image"
    return 1
  fi
  if ! restart; then
    printf '%s\n' "$label" >"$STATE_DIR/rollback-pending"
    log "ROLLBACK FAILED: $LOCAL_TAG is $last_good again but the restart failed; the next run restarts it"
    return 1
  fi
  write_status "$label"
  log "rolled back to $last_good"
}

# A rollback whose restart failed: restart now. Returns non-zero if it fails again.
finish_pending_rollback() {
  [[ -f $STATE_DIR/rollback-pending ]] || return 0
  if ! restart; then
    log "ROLLBACK FAILED: the pending restart failed again"
    return 1
  fi
  local label
  label=$(<"$STATE_DIR/rollback-pending")
  rm -f "$STATE_DIR/rollback-pending"
  [[ $label =~ $VERSION_PATTERN ]] && write_status "$label"
  log "finished the pending rollback restart"
}

glimly_update() {
  mkdir -p "$STATE_DIR"

  # One run at a time. flock is optional so the tests run where it is missing.
  if command -v flock >/dev/null; then
    exec 9>"$STATE_DIR/lock"
    if ! flock -n 9; then
      log "another update is running; skipping"
      return 0
    fi
  fi

  finish_pending_rollback || return 1

  # Still on a release that failed (last night's rollback could not retag): try the rollback again.
  local current
  current=$(image_id "$LOCAL_TAG")
  if is_bad "$current"; then
    log "$LOCAL_TAG ($current) is a failed release; retrying the rollback"
    if roll_back "$(image_label "$current")"; then
      return 1
    fi
    [[ -f $STATE_DIR/rollback-pending ]] && return 1
    log "rollback still impossible; trying the configured release instead"
  fi

  local rc=0
  read_plan || rc=$?
  if ((rc != 0)); then
    if [[ -z $current ]]; then
      log "update-plan failed (exit $rc): $LOCAL_TAG is missing; re-run ./setup.sh"
    else
      log "update-plan failed (exit $rc); not updating"
    fi
    return 0
  fi
  if [[ $PLAN_UPDATES == manual ]]; then
    log "updates are manual; nothing to do"
    return 0
  fi
  if [[ $PLAN_UPDATES != auto ]]; then
    log "unexpected update-plan output; not updating"
    return 1
  fi
  if [[ ! $PLAN_VERSION =~ $VERSION_PATTERN ]]; then
    log "invalid version from update-plan; not updating"
    return 1
  fi

  local ref=$GLIMLY_IMAGE:$PLAN_VERSION
  rc=0
  "$DOCKER" pull "$ref" >/dev/null 2>&1 || rc=$?
  if ((rc != 0)); then
    log "pull of $ref failed (exit $rc); nothing changed"
    return 0
  fi

  local target
  target=$(image_id "$ref")
  if [[ -z $target ]]; then
    log "no image id for $ref after the pull; nothing changed"
    return 0
  fi
  if [[ $target == "$current" ]] && ! is_unproven "$current"; then
    log "$ref is already running ($target)"
    return 0
  fi
  if is_bad "$target"; then
    log "$ref ($target) failed before; skipping until a newer release"
    return 0
  fi

  # Keep the earlier last-good when there is no current image (first run) or the current one failed or never ran.
  if [[ -n $current ]] && ! is_bad "$current" && ! is_unproven "$current"; then
    save_last_good "$current"
  fi
  local started reason restart_failed=false
  started=$(now_iso)
  log "updating ${current:-<none>} -> $target ($ref)"
  if ! "$DOCKER" tag "$target" "$LOCAL_TAG" >/dev/null 2>&1; then
    reason="could not tag $target as $LOCAL_TAG"
  elif ! restart; then
    reason="restart on $target failed"
    restart_failed=true
  elif ! wait_until_up "$started"; then
    reason="$ref ($target) did not come up within ${WAIT_SECONDS}s"
    # Only the release's own failure marks it bad; a docker hiccup may pass by tomorrow.
    printf '%s\n' "$target" >>"$STATE_DIR/bad"
  else
    rm -f "$STATE_DIR/status.json" "$STATE_DIR/unproven"
    log "updated to $ref ($target)"
    remove_old_images
    return 0
  fi

  log "$reason; rolling back"
  # Failing or not, the run exits 1; `|| true` keeps set -e from skipping the marker below.
  roll_back "$(image_label "$target" "$PLAN_VERSION")" || true
  # glimly:current still names a release that never started: tomorrow must not take it as running.
  if [[ $restart_failed == true && $(image_id "$LOCAL_TAG") == "$target" ]]; then
    printf '%s\n' "$target" >"$STATE_DIR/unproven"
  fi
  return 1
}
