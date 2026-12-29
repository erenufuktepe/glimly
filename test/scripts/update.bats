#!/usr/bin/env bats
# host/glimly-update against stub docker and curl (test/scripts/stubs).
# Image ids: aa01 running, bb02 the 1.2.0 release, cc03 a newer release.

bats_require_minimum_version 1.5.0

setup() {
  export STUB_DIR="$BATS_TEST_TMPDIR/stub"
  export GLIMLY_DIR="$BATS_TEST_TMPDIR/home"
  # A run that ignored GLIMLY_DIR would land here, not in the real home.
  export HOME="$BATS_TEST_TMPDIR/user"
  export DOCKER="$BATS_TEST_DIRNAME/stubs/docker"
  export CURL="$BATS_TEST_DIRNAME/stubs/curl"
  export KIOSK_RELOAD="$BATS_TEST_DIRNAME/stubs/kiosk-reload"
  export WAIT_SECONDS=2 POLL_SECONDS=1
  UPDATER="$BATS_TEST_DIRNAME/../../host/glimly-update"
  STATE="$GLIMLY_DIR/cache/update"
  mkdir -p "$STUB_DIR/tags" "$STUB_DIR/labels" "$GLIMLY_DIR/config" "$GLIMLY_DIR/app"
  : >"$STUB_DIR/calls"

  plan auto 1.2.0
  tag glimly:current sha256:aa01
  # What `docker pull` leaves behind: the release tag pointing at its image.
  tag ghcr.io/erenufuktepe/glimly:1.2.0 sha256:bb02
  echo 1.2.0 >"$STUB_DIR/labels/sha256_bb02"
}

plan() { printf 'updates=%s\nversion=%s\n' "$1" "$2" >"$STUB_DIR/plan"; }
tag() { printf '%s' "$2" >"$STUB_DIR/tags/${1//[\/:]/_}"; }
current() { cat "$STUB_DIR/tags/glimly_current"; }
render_at() { printf '{"at":"%s","mode":"day"}' "$1" >"$STUB_DIR/rendered"; }
fresh_render() { render_at 2999-01-01T00:00:00.000Z; }
stale_render() { render_at 2000-01-01T00:00:00.000Z; }
calls() { grep -c -- "$1" "$STUB_DIR/calls" || true; }
new_night() { : >"$STUB_DIR/calls"; }
# Pins `date` so the run starts at a known second.
freeze_clock() {
  mkdir -p "$BATS_TEST_TMPDIR/bin"
  printf '#!/usr/bin/env bash\necho %s\n' "$1" >"$BATS_TEST_TMPDIR/bin/date"
  chmod +x "$BATS_TEST_TMPDIR/bin/date"
  export PATH="$BATS_TEST_TMPDIR/bin:$PATH"
}
status_is() { grep -Eq "^\\{\"rolledBack\":\"$1\",\"at\":\"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z\"\\}\$" "$STATE/status.json"; }

@test "manual updates: no pull" {
  plan manual 1.2.0
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ "$(calls 'docker pull')" -eq 0 ]
  grep -q 'manual' "$STATE/update.log"
}

@test "update-plan fails: no pull, exit 0" {
  echo 2 >"$STUB_DIR/plan.rc"
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ "$(calls 'docker pull')" -eq 0 ]
  grep -q 'update-plan failed' "$STATE/update.log"
}

@test "CLI runs as the calling user with the config folder" {
  plan manual 1.2.0
  run "$UPDATER"
  grep -q -- "docker run --rm --user $(id -u):$(id -g) -v $GLIMLY_DIR/config:/data/config:ro glimly:current glimly-cli update-plan" "$STUB_DIR/calls"
}

@test "a version with bad characters is rejected" {
  plan auto '1.2.0;rm'
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(calls 'docker pull')" -eq 0 ]
  grep -q 'invalid version' "$STATE/update.log"
}

@test "pull fails: nothing tagged or restarted" {
  echo 1 >"$STUB_DIR/pull.rc"
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ "$(calls 'docker pull ghcr.io/erenufuktepe/glimly:1.2.0')" -eq 1 ]
  [ "$(calls 'docker tag')" -eq 0 ]
  [ "$(calls 'docker compose')" -eq 0 ]
  [ "$(current)" = sha256:aa01 ]
}

@test "same image id: no restart" {
  tag ghcr.io/erenufuktepe/glimly:1.2.0 sha256:aa01
  run "$UPDATER"
  [ "$status" -eq 0 ]
  grep -q 'already running' "$STATE/update.log"
  [ "$(calls 'docker tag')" -eq 0 ]
  [ "$(calls 'docker compose')" -eq 0 ]
}

@test "image listed as bad: no restart" {
  mkdir -p "$STATE"
  printf 'sha256:dd04\nsha256:bb02\n' >"$STATE/bad"
  run "$UPDATER"
  [ "$status" -eq 0 ]
  grep -q 'failed before' "$STATE/update.log"
  [ "$(calls 'docker tag')" -eq 0 ]
  [ "$(calls 'docker compose')" -eq 0 ]
}

@test "healthy and rendered: glimly:current is the new image, no status" {
  fresh_render
  mkdir -p "$STATE"
  echo '{"rolledBack":"1.1.0","at":"2026-01-01T00:00:00Z"}' >"$STATE/status.json"
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ "$(current)" = sha256:bb02 ]
  [ "$(cat "$STATE/last-good")" = sha256:aa01 ]
  [ ! -e "$STATE/status.json" ]
  [ "$(calls "docker compose -f $GLIMLY_DIR/app/compose.yaml up -d glimly")" -eq 1 ]
}

@test "a render in the start second, with milliseconds, counts" {
  freeze_clock 2026-12-27T03:00:00Z
  render_at 2026-12-27T03:00:00.250Z
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ "$(current)" = sha256:bb02 ]
}

@test "a render one second before the start is stale" {
  freeze_clock 2026-12-27T03:00:00Z
  render_at 2026-12-27T02:59:59.999Z
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:aa01 ]
}

@test "healthy but never rendered: rolled back after the wait" {
  stale_render
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:aa01 ]
  grep -qx 'sha256:bb02' "$STATE/bad"
  [ "$(calls 'docker compose')" -eq 2 ]
  status_is '1\.2\.0'
  grep -q 'did not come up' "$STATE/update.log"
}

@test "rendered but unhealthy: rolled back" {
  fresh_render
  echo 503 >"$STUB_DIR/health"
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:aa01 ]
  grep -qx 'sha256:bb02' "$STATE/bad"
}

@test "compose up fails on the way forward: rolled back, not marked bad" {
  fresh_render
  echo 1 >"$STUB_DIR/up.rc"
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:aa01 ]
  [ ! -s "$STATE/bad" ]
  grep -q 'restart on sha256:bb02 failed' "$STATE/update.log"
  run ! grep -q 'did not come up' "$STATE/update.log"
}

@test "after a rollback: the same release is skipped, a newer one is tried" {
  stale_render
  run "$UPDATER"
  [ "$status" -eq 1 ]

  new_night
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ "$(calls 'docker compose')" -eq 0 ]
  [ "$(current)" = sha256:aa01 ]

  plan auto 1.2.1
  tag ghcr.io/erenufuktepe/glimly:1.2.1 sha256:cc03
  fresh_render
  new_night
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ "$(calls 'docker compose')" -eq 1 ]
  [ "$(current)" = sha256:cc03 ]
}

@test "no last-good to roll back to: exit 1, never tags an empty id" {
  rm "$STUB_DIR/tags/glimly_current"
  stale_render
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(calls 'docker tag')" -eq 1 ]
  [ "$(calls 'docker tag sha256:bb02 glimly:current')" -eq 1 ]
  grep -q 'ROLLBACK FAILED' "$STATE/update.log"
  [ ! -e "$STATE/status.json" ]
}

@test "rollback retag failed: the next night retries the rollback instead of updating" {
  stale_render
  echo sha256:aa01 >"$STUB_DIR/tag.fail"
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:bb02 ]
  grep -q 'ROLLBACK FAILED' "$STATE/update.log"

  rm "$STUB_DIR/tag.fail"
  new_night
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:aa01 ]
  [ "$(calls 'docker compose')" -eq 1 ]
  [ "$(calls 'docker pull')" -eq 0 ]
  [ "$(calls 'glimly-cli update-plan')" -eq 0 ]
  [ "$(cat "$STATE/last-good")" = sha256:aa01 ]
  status_is '1\.2\.0'
}

@test "rollback failed with no last-good: a newer release is tried, the bad id never becomes last-good" {
  rm "$STUB_DIR/tags/glimly_current"
  stale_render
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:bb02 ]

  plan auto 1.2.1
  tag ghcr.io/erenufuktepe/glimly:1.2.1 sha256:cc03
  new_night
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(calls 'docker pull ghcr.io/erenufuktepe/glimly:1.2.1')" -eq 1 ]
  [ "$(calls 'docker tag sha256:cc03 glimly:current')" -eq 1 ]
  run ! grep -qx 'sha256:bb02' "$STATE/last-good"
  grep -qx 'sha256:cc03' "$STATE/bad"
}

@test "rollback restart failed: the next night restarts first" {
  stale_render
  # The forward restart works, the rollback's does not.
  echo 1 >"$STUB_DIR/up.fail_after"
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:aa01 ]
  [ -e "$STATE/rollback-pending" ]
  [ ! -e "$STATE/status.json" ]

  rm "$STUB_DIR/up.fail_after"
  new_night
  run "$UPDATER"
  [ "$(sed -n 1p "$STUB_DIR/calls")" = "docker compose -f $GLIMLY_DIR/app/compose.yaml up -d glimly" ]
  [ ! -e "$STATE/rollback-pending" ]
  status_is '1\.2\.0'
  [ "$(calls 'docker compose')" -eq 1 ]
}

@test "the log holds timestamps, versions and ids only" {
  stale_render
  run "$UPDATER"
  grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z ' "$STATE/update.log"
  run ! grep -Eqi 'token|password|https?://' "$STATE/update.log"
}

@test "kiosk reload: once after the forward restart, before health and render are polled" {
  fresh_render
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ "$(calls kiosk-reload)" -eq 1 ]
  up=$(grep -n '^docker compose' "$STUB_DIR/calls" | cut -d: -f1)
  reload=$(grep -n '^kiosk-reload' "$STUB_DIR/calls" | cut -d: -f1)
  poll=$(grep -n '^curl' "$STUB_DIR/calls" | head -n 1 | cut -d: -f1)
  ((up < reload && reload < poll))
}

@test "kiosk reload: after the forward restart and again after the rollback's" {
  stale_render
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(calls 'docker compose')" -eq 2 ]
  [ "$(calls kiosk-reload)" -eq 2 ]
  [ "$(tail -n 1 "$STUB_DIR/calls")" = kiosk-reload ]
}

@test "kiosk reload: after the pending rollback's restart, not when a restart fails" {
  stale_render
  echo 1 >"$STUB_DIR/up.fail_after"
  run "$UPDATER"
  [ "$(calls kiosk-reload)" -eq 1 ]

  rm "$STUB_DIR/up.fail_after"
  new_night
  run "$UPDATER"
  [ "$(sed -n 2p "$STUB_DIR/calls")" = kiosk-reload ]
  [ "$(calls kiosk-reload)" -eq 1 ]
}

@test "kiosk reload failing never changes the outcome" {
  echo 1 >"$STUB_DIR/reload.rc"
  fresh_render
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ "$(current)" = sha256:bb02 ]
  grep -q 'kiosk reload failed (exit 1)' "$STATE/update.log"

  plan auto 1.2.1
  tag ghcr.io/erenufuktepe/glimly:1.2.1 sha256:cc03
  stale_render
  new_night
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:bb02 ]
  grep -qx 'sha256:cc03' "$STATE/bad"
  status_is '1\.2\.1'
}

@test "kiosk reload hook: kills only the glimly-kiosk profile's Chromium; nothing running is fine" {
  mkdir -p "$BATS_TEST_TMPDIR/bin"
  printf '#!/usr/bin/env bash\nprintf "pkill %%s\\n" "$*" >>"%s"\nexit 1\n' "$STUB_DIR/calls" >"$BATS_TEST_TMPDIR/bin/pkill"
  chmod +x "$BATS_TEST_TMPDIR/bin/pkill"
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" HOME=/home/kiosk XDG_RUNTIME_DIR=/run/user/1000 \
    run "$BATS_TEST_DIRNAME/../../host/glimly-kiosk-reload"
  [ "$status" -eq 0 ]
  grep -qxF 'pkill -f -- --user-data-dir=/home/kiosk/.cache/glimly-kiosk( |$)' "$STUB_DIR/calls"
}

# --- Old images ---------------------------------------------------------------------------------------------

REPO=ghcr.io/erenufuktepe/glimly
LABEL=org.opencontainers.image.source=https://github.com/erenufuktepe/glimly
refs() { mkdir -p "$STUB_DIR/refs"; local id=$1; shift; printf '%s\n' "$@" >"$STUB_DIR/refs/${id/:/_}"; }

@test "last-good: the running image is tagged glimly:last-good before glimly:current moves" {
  fresh_render
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ "$(cat "$STUB_DIR/tags/glimly_last-good")" = sha256:aa01 ]
  keep=$(grep -n '^docker tag sha256:aa01 glimly:last-good' "$STUB_DIR/calls" | cut -d: -f1)
  move=$(grep -n '^docker tag sha256:bb02 glimly:current' "$STUB_DIR/calls" | cut -d: -f1)
  ((keep < move))
}

@test "rollback still works when glimly:last-good is the only tag left on the old image" {
  # The stub refuses to tag an id no tag points at, as after a prune.
  stale_render
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:aa01 ]
  run ! grep -q 'ROLLBACK FAILED' "$STATE/update.log"
}

@test "cleanup after a confirmed update: only Glimly's old images go, never with -f or a prune" {
  fresh_render
  printf '%s\n' sha256:bb02 sha256:aa01 sha256:0d01 sha256:0d02 sha256:0d03 sha256:0d04 >"$STUB_DIR/repo_images"
  printf '%s\n' sha256:bb02 sha256:1ab1 sha256:f0e1 >"$STUB_DIR/label_images"
  refs sha256:0d01 "$REPO:1.0.0" "$REPO@sha256:1111"
  refs sha256:0d02 "$REPO@sha256:2222"
  refs sha256:0d03 "$REPO:0.9.0"
  refs sha256:0d04 "$REPO:0.8.0" 'glimly:keep-me'
  refs sha256:f0e1 'someone/else:latest'
  echo sha256:0d03 >"$STUB_DIR/used"
  run "$UPDATER"
  [ "$status" -eq 0 ]
  grep -qx "docker image ls -q --no-trunc $REPO" "$STUB_DIR/calls"
  grep -qx "docker image ls -q --no-trunc --filter label=$LABEL" "$STUB_DIR/calls"
  [ "$(grep '^docker rmi' "$STUB_DIR/calls" | sort)" = "$(printf '%s\n' "docker rmi $REPO:1.0.0" 'docker rmi sha256:0d02' 'docker rmi sha256:1ab1' | sort)" ]
  [ "$(calls prune)" -eq 0 ]
}

@test "cleanup: a failed removal only logs" {
  fresh_render
  echo sha256:0d01 >"$STUB_DIR/repo_images"
  echo 1 >"$STUB_DIR/rmi.rc"
  run "$UPDATER"
  [ "$status" -eq 0 ]
  grep -q 'could not remove old image sha256:0d01' "$STATE/update.log"
}

@test "cleanup: nothing is removed after a rollback" {
  stale_render
  echo sha256:0d01 >"$STUB_DIR/repo_images"
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(calls 'docker rmi')" -eq 0 ]
}

@test "unproven: a release that never started is not 'already running' or last-good the next night" {
  fresh_render
  echo 1 >"$STUB_DIR/up.rc"
  echo sha256:aa01 >"$STUB_DIR/tag.fail"
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [ "$(current)" = sha256:bb02 ]
  [ "$(cat "$STATE/unproven")" = sha256:bb02 ]

  new_night
  run "$UPDATER"
  [ "$status" -eq 1 ]
  [[ $output != *'already running'* ]]
  [ "$(calls 'docker compose')" -eq 1 ]
  [ "$(cat "$STATE/last-good")" = sha256:aa01 ]
  [ "$(cat "$STUB_DIR/tags/glimly_last-good")" = sha256:aa01 ]

  rm "$STUB_DIR/up.rc"
  new_night
  run "$UPDATER"
  [ "$status" -eq 0 ]
  [ ! -e "$STATE/unproven" ]
  [ "$(cat "$STATE/last-good")" = sha256:aa01 ]
}

@test "unproven: not written when the rollback's retag worked" {
  fresh_render
  echo 1 >"$STUB_DIR/up.rc"
  run "$UPDATER"
  [ ! -e "$STATE/unproven" ]
}

@test "update-plan fails with no glimly:current: the log says to re-run setup" {
  rm "$STUB_DIR/tags/glimly_current"
  echo 125 >"$STUB_DIR/plan.rc"
  run "$UPDATER"
  [ "$status" -eq 0 ]
  grep -q 'glimly:current is missing; re-run ./setup.sh' "$STATE/update.log"
}
