#!/usr/bin/env bash
# Turns Raspberry Pi OS (trixie or bookworm, 64-bit, desktop with labwc) into a Glimly frame. Safe to re-run:
# it applies glimly.yaml's schedule, display, share and timezone settings to the Pi.
# It never overwrites a whole file it did not write (header "managed by glimly setup.sh"; its cursor theme folder
# aside), but it does change system settings and edits smb.conf and labwc's files: docs/install.md lists them.
#
# Library functions live in host/lib; the bats tests in test/scripts source this file without running main.

# shellcheck source-path=SCRIPTDIR
APP_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=host/lib/common.sh
source "$APP_DIR/host/lib/common.sh"
# shellcheck source=host/lib/packages.sh
source "$APP_DIR/host/lib/packages.sh"
# shellcheck source=host/lib/kiosk.sh
source "$APP_DIR/host/lib/kiosk.sh"
# shellcheck source=host/lib/cursor.sh
source "$APP_DIR/host/lib/cursor.sh"
# shellcheck source=host/lib/samba.sh
source "$APP_DIR/host/lib/samba.sh"
# shellcheck source=host/lib/timers.sh
source "$APP_DIR/host/lib/timers.sh"
# shellcheck source=host/lib/stack.sh
source "$APP_DIR/host/lib/stack.sh"

usage() {
  cat <<'EOF'
Usage:
  ./setup.sh [--replace-kiosk]     set up or update this Pi as a Glimly frame (run as the desktop user)
  ./setup.sh share-user add NAME   add another login for the photos network share
  ./setup.sh --help                show this help

Run it from the checkout at ~/glimly/app. Re-run it after changing schedule, display, share or
location.timezone in ~/glimly/config/glimly.yaml.

Options:
  --replace-kiosk   labwc's autostart already starts another kiosk: comment that line out (a copy is kept as
                    autostart.bak) and start Glimly instead. Without it, setup.sh warns and leaves it alone.

Environment:
  GLIMLY_DIR     base folder (default ~/glimly): config/, photos/, cache/ and the checkout in app/
  GLIMLY_IMAGE   image to pull (default ghcr.io/erenufuktepe/glimly)

Private images need a one-time `docker login ghcr.io` by hand; setup.sh never handles tokens.
EOF
}

# Sets GLIMLY_DIR to an absolute path without characters that Samba, systemd or cron would read specially.
resolve_glimly_dir() {
  GLIMLY_DIR=${GLIMLY_DIR:-$HOME/glimly}
  [[ $GLIMLY_DIR == \~/* ]] && GLIMLY_DIR="$HOME/${GLIMLY_DIR#\~/}"
  GLIMLY_DIR=${GLIMLY_DIR%/}
  [[ $GLIMLY_DIR =~ $SAFE_PATH ]] ||
    die "GLIMLY_DIR must be an absolute path of letters, digits, . _ - and / (got '$GLIMLY_DIR')"
  export GLIMLY_DIR
}

# load_device_config: what the Pi needs from glimly.yaml, from the image's CLI, checked line by line.
# Sets TIMERS, RENDERED_TIMERS (a temp dir), DISPLAY_OUTPUT, DISPLAY_MODE, SHARE_GUEST, SHARE_CONFIG, TIMEZONE.
# An invalid config exits 2 here, before any timer, share or kiosk file is touched.
load_device_config() {
  local out key value
  if ! TIMERS=$(glimly_cli timers); then
    die "glimly.yaml is invalid (see above). Nothing was changed: the timers, shares and kiosk keep their last settings. Fix $GLIMLY_DIR/config/glimly.yaml, then re-run ./setup.sh" 2
  fi
  RENDERED_TIMERS=$(mktemp -d)
  render_timers "$RENDERED_TIMERS" <<<"$TIMERS" || die "could not read the schedule from glimly-cli" 2

  DISPLAY_OUTPUT='' DISPLAY_MODE='' SHARE_GUEST='' SHARE_CONFIG='' TIMEZONE=''
  out=$(glimly_cli display) || die "glimly-cli display failed" 2
  while IFS='=' read -r key value; do
    case $key in
      output) DISPLAY_OUTPUT=$value ;;
      mode) DISPLAY_MODE=$value ;;
    esac
  done <<<"$out"
  out=$(glimly_cli share) || die "glimly-cli share failed" 2
  while IFS='=' read -r key value; do
    case $key in
      guest) SHARE_GUEST=$value ;;
      configShare) SHARE_CONFIG=$value ;;
    esac
  done <<<"$out"
  out=$(glimly_cli timezone) || die "glimly-cli timezone failed" 2
  while IFS='=' read -r key value; do
    case $key in timezone) TIMEZONE=$value ;; esac
  done <<<"$out"

  [[ $DISPLAY_OUTPUT =~ ^[A-Za-z0-9._-]+$ && $DISPLAY_MODE =~ ^[1-9][0-9]*x[1-9][0-9]*$ ]] ||
    die "unexpected display answer from glimly-cli" 2
  [[ $SHARE_GUEST =~ ^(true|false)$ && $SHARE_CONFIG =~ ^(true|false)$ ]] ||
    die "unexpected share answer from glimly-cli" 2
  [[ $TIMEZONE =~ ^[A-Za-z0-9._+-]+(/[A-Za-z0-9._+-]+)*$ ]] || die "unexpected timezone answer from glimly-cli" 2
}

# configure REPLACE_KIOSK: everything that follows glimly.yaml, in order. Reads the config first.
configure() {
  local replace=$1
  load_device_config

  step "Timezone"
  set_timezone "$TIMEZONE"

  if [[ $DISPLAY_OUTPUT == auto ]]; then
    step "Kiosk on $KIOSK_URL (the connected monitor at $DISPLAY_MODE)"
  else
    step "Kiosk on $KIOSK_URL ($DISPLAY_OUTPUT at $DISPLAY_MODE)"
  fi
  install_kiosk "$DISPLAY_OUTPUT" "$DISPLAY_MODE" "$replace"
  install_cursor "$replace"

  step "Network share"
  install_samba "$SHARE_GUEST" "$SHARE_CONFIG"

  step "Timers: screen on/off, daily reboot, nightly update"
  install_timers "$RENDERED_TIMERS" "$HOME/.config/systemd/user"
  install_reboot_cron <<<"$TIMERS"
  rm -rf "$RENDERED_TIMERS"

  step "Starting Glimly"
  start_stack
}

# Docker group membership only applies to new logins: carry on in a shell that has it.
with_docker_group() {
  "$DOCKER" info >/dev/null 2>&1 && return 0
  if [[ -z ${GLIMLY_SETUP_SG:-} ]] && in_group "$USER" docker; then
    note "continuing with the docker group (log out and back in for your own shells to get it)"
    export GLIMLY_SETUP_SG=1
    exec sg docker -c "$(printf '%q ' "$APP_DIR/setup.sh" "$@")"
  fi
  die "cannot reach Docker as $(id -un). Log out and back in (or reboot), then re-run ./setup.sh"
}

setup_device() {
  local replace=$1 codename
  shift
  [[ $APP_DIR == "$GLIMLY_DIR/app" ]] ||
    die "run setup.sh from the checkout at $GLIMLY_DIR/app (this one is $APP_DIR), or set GLIMLY_DIR"
  codename=$(os_codename) || die "cannot read the release from /etc/os-release"
  chromium_packages "$codename" >/dev/null || die "Raspberry Pi OS $codename is not supported (trixie or bookworm)"

  step "Packages ($codename)"
  install_packages "$codename"
  ensure_docker "$codename"
  with_docker_group "$@"

  step "Folders in $GLIMLY_DIR"
  make_dirs
  write_starter_config "$TEMPLATES/glimly.example.yaml" "$GLIMLY_DIR/config/glimly.yaml"
  write_env

  step "Image"
  ensure_image

  step "Checking glimly.yaml"
  configure "$replace"

  step "Keeping timers running without a login"
  "$SUDO" loginctl enable-linger "$USER"

  step "Done"
  note "Photos: copy them to the 'photos' share on this Pi (\\\\$(hostname)\\photos), login '$FIRST_LOGIN'."
  note "Add another share login: ./setup.sh share-user add NAME"
  if [[ ${KIOSK_SKIPPED:-} == true ]]; then
    warn "the kiosk was not added because another kiosk starts on login (see above)."
  elif [[ -n ${AUTOLOGIN_PROBLEM:-} ]]; then
    warn "the kiosk will not start after a reboot until the desktop logs in $USER on labwc: $AUTOLOGIN_PROBLEM"
  else
    note "Reboot to start the kiosk: sudo reboot"
  fi
}

main() {
  local replace=false args=("$@")
  case ${1:-} in
    -h | --help)
      usage
      return 0
      ;;
    share-user)
      [[ ${2:-} == add && -n ${3:-} && $# -eq 3 ]] || die "usage: ./setup.sh share-user add NAME"
      [[ $EUID -ne 0 ]] || die "run as the desktop user, not root (sudo is used where needed)"
      share_user_add "$3"
      return 0
      ;;
  esac
  while (($#)); do
    case $1 in
      --replace-kiosk) replace=true ;;
      *) die "unknown option '$1' (see ./setup.sh --help)" ;;
    esac
    shift
  done
  [[ $EUID -ne 0 ]] || die "run as the desktop user, not root (sudo is used where needed)"
  resolve_glimly_dir
  setup_device "$replace" "${args[@]}"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  set -euo pipefail
  main "$@"
fi
