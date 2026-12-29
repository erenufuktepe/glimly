#!/usr/bin/env bash
# The schedule outside the container: glimly-cli `timers` lines become systemd user timers that turn the screen
# on and off, a root cron file for the daily reboot, and the nightly update timer.
# Lines: `<weekday|weekend> <on|off|reboot> HH:MM`, a reboot line may end in `prev` (fires the evening before).

SYSTEMCTL=${SYSTEMCTL:-systemctl}
REBOOT_CRON=/etc/cron.d/glimly-reboot
TIMER_LINE='^(weekday|weekend) (on|off|reboot) ([01][0-9]|2[0-3]):([0-5][0-9])( prev)?$'

# calendar_days DAYTYPE [prev]: the systemd day set.
calendar_days() {
  case $1:${2:-} in
    weekday:) printf 'Mon..Fri' ;;
    weekend:) printf 'Sat,Sun' ;;
    weekday:prev) printf 'Sun..Thu' ;;
    weekend:prev) printf 'Fri,Sat' ;;
  esac
}

# cron_days DAYTYPE [prev]: the same day set in cron's day-of-week field.
cron_days() {
  case $1:${2:-} in
    weekday:) printf '1-5' ;;
    weekend:) printf '0,6' ;;
    weekday:prev) printf '0-4' ;;
    weekend:prev) printf '5,6' ;;
  esac
}

# check_timers < LINES: exit 2 naming the first line that is not a timers line.
check_timers() {
  local line
  while IFS= read -r line || [[ -n $line ]]; do
    [[ -z $line ]] && continue
    if [[ ! $line =~ $TIMER_LINE ]] || [[ -n ${BASH_REMATCH[5]} && ${BASH_REMATCH[2]} != reboot ]]; then
      printf 'setup.sh: unexpected timers line from glimly-cli: %q\n' "$line" >&2
      return 2
    fi
  done
}

# render_timers DIR < LINES: one glimly-screen-<day>-<on|off>.timer per on/off line, written into DIR.
# Checks every line first: a bad one writes nothing.
render_timers() {
  local dir=$1 lines line day action
  lines=$(cat)
  check_timers <<<"$lines" || return 2
  mkdir -p "$dir"
  while IFS= read -r line; do
    [[ $line =~ $TIMER_LINE ]] || continue
    day=${BASH_REMATCH[1]} action=${BASH_REMATCH[2]}
    [[ $action == reboot ]] && continue
    cat >"$dir/glimly-screen-$day-$action.timer" <<EOF
# $MANAGED: rewritten on every run from glimly.yaml's schedule.
[Unit]
Description=Glimly screen $action ($day)

[Timer]
OnCalendar=$(calendar_days "$day") ${BASH_REMATCH[3]}:${BASH_REMATCH[4]}
Unit=glimly-screen@$action.service

[Install]
WantedBy=timers.target
EOF
  done <<<"$lines"
}

# render_cron_reboot < LINES: /etc/cron.d/glimly-reboot on stdout, one line per reboot line.
render_cron_reboot() {
  local line
  printf '# %s: rewritten on every run from glimly.yaml'"'"'s schedule.\n' "$MANAGED"
  printf '# A daily reboot shortly before the screen turns on gives Chromium a fresh start.\n'
  printf 'SHELL=/bin/sh\nPATH=/usr/sbin:/usr/bin:/sbin:/bin\n'
  while IFS= read -r line; do
    [[ $line =~ $TIMER_LINE && ${BASH_REMATCH[2]} == reboot ]] || continue
    printf '%d %d * * %s root /sbin/shutdown -r now\n' "$((10#${BASH_REMATCH[4]}))" "$((10#${BASH_REMATCH[3]}))" \
      "$(cron_days "${BASH_REMATCH[1]}" "${BASH_REMATCH[5]# }")"
  done
}

# install_timers RENDERED_DIR UNIT_DIR: replaces the old screen timers with the rendered ones, installs the screen
# service and the update timer, and enables them. A same-named unit setup.sh did not write is left alone.
install_timers() {
  local rendered=$1 units=$2 file name tmp timers=()
  mkdir -p "$units"
  for file in "$units"/glimly-screen-*.timer; do
    [[ -e $file ]] || continue
    name=${file##*/}
    [[ -e $rendered/$name ]] && continue
    if is_managed "$file"; then
      "$SYSTEMCTL" --user disable --now "$name" >/dev/null 2>&1 || true
      rm -f "$file"
    fi
  done
  tmp=$(mktemp -d)
  render_template "$TEMPLATES/glimly-screen@.service" BIN_DIR="$HOME/.local/bin" >"$tmp/glimly-screen@.service"
  render_template "$TEMPLATES/glimly-update.service" GLIMLY_DIR="$GLIMLY_DIR" APP_DIR="$GLIMLY_DIR/app" \
    >"$tmp/glimly-update.service"
  cp "$TEMPLATES/glimly-update.timer" "$tmp/glimly-update.timer"
  for file in "$tmp"/* "$rendered"/*.timer; do
    [[ -e $file ]] || continue
    name=${file##*/}
    if [[ -e $units/$name ]] && ! is_managed "$units/$name"; then
      warn "$units/$name was not written by setup.sh; left as it is"
      continue
    fi
    install_managed "$file" "$units/$name" 644
    [[ $name == *.timer ]] && timers+=("$name")
  done
  rm -rf "$tmp"
  "$SYSTEMCTL" --user daemon-reload
  if ((${#timers[@]})); then "$SYSTEMCTL" --user enable --now "${timers[@]}" >/dev/null; fi
}

# install_reboot_cron < LINES
install_reboot_cron() {
  local tmp
  tmp=$(mktemp)
  render_cron_reboot >"$tmp"
  install_managed "$tmp" "$REBOOT_CRON" 644 root
  rm -f "$tmp"
}
