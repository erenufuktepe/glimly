#!/usr/bin/env bats
# Re-running setup.sh (Review Focus 4) and an invalid glimly.yaml (Review Focus 5).
# Everything writes under $BATS_TEST_TMPDIR; systemctl and sudo are stubs that only record their calls.

setup() {
  export HOME="$BATS_TEST_TMPDIR/user"
  mkdir -p "$HOME"
  ROOT="$BATS_TEST_DIRNAME/../.."
  export GLIMLY_DIR="$HOME/glimly"
  CALLS="$BATS_TEST_TMPDIR/calls"
  : >"$CALLS"
  mkdir -p "$BATS_TEST_TMPDIR/bin"
  printf '#!/usr/bin/env bash\nprintf "systemctl %%s\\n" "$*" >>"%s"\n' "$CALLS" >"$BATS_TEST_TMPDIR/bin/systemctl"
  chmod +x "$BATS_TEST_TMPDIR/bin/systemctl"
  export SYSTEMCTL="$BATS_TEST_TMPDIR/bin/systemctl"
  # shellcheck source=/dev/null
  source "$ROOT/setup.sh"
}

checksum() { find "$1" -type f -print0 | sort -z | xargs -0 cksum; }

@test "ensure_line adds the include line once across two runs" {
  printf '[global]\n   workgroup = WORKGROUP' >"$BATS_TEST_TMPDIR/smb.conf"
  ensure_line "$BATS_TEST_TMPDIR/smb.conf" 'include = /etc/samba/glimly.conf'
  ensure_line "$BATS_TEST_TMPDIR/smb.conf" 'include = /etc/samba/glimly.conf'
  [ "$(grep -cx 'include = /etc/samba/glimly.conf' "$BATS_TEST_TMPDIR/smb.conf")" -eq 1 ]
  # The file had no final newline: the include still lands on a line of its own.
  grep -qx '   workgroup = WORKGROUP' "$BATS_TEST_TMPDIR/smb.conf"
}

@test "write_starter_config leaves an existing glimly.yaml byte-identical" {
  mkdir -p "$GLIMLY_DIR/config"
  printf 'location: {latitude: 1, longitude: 2}\n# mine\n' >"$GLIMLY_DIR/config/glimly.yaml"
  before=$(cksum <"$GLIMLY_DIR/config/glimly.yaml")
  write_starter_config "$ROOT/host/templates/glimly.example.yaml" "$GLIMLY_DIR/config/glimly.yaml"
  write_starter_config "$ROOT/host/templates/glimly.example.yaml" "$GLIMLY_DIR/config/glimly.yaml"
  [ "$(cksum <"$GLIMLY_DIR/config/glimly.yaml")" = "$before" ]
}

@test "write_starter_config writes the example when there is none" {
  write_starter_config "$ROOT/host/templates/glimly.example.yaml" "$GLIMLY_DIR/config/glimly.yaml"
  cmp -s "$ROOT/host/templates/glimly.example.yaml" "$GLIMLY_DIR/config/glimly.yaml"
}

@test "install_managed never replaces a file setup.sh did not write" {
  printf 'someone else\n' >"$BATS_TEST_TMPDIR/theirs"
  printf '# managed by glimly setup.sh\nours\n' >"$BATS_TEST_TMPDIR/new"
  run install_managed "$BATS_TEST_TMPDIR/new" "$BATS_TEST_TMPDIR/theirs" 644
  [ "$status" -ne 0 ]
  [[ $output == *'not written by setup.sh'* ]]
  [ "$(cat "$BATS_TEST_TMPDIR/theirs")" = 'someone else' ]
}

@test "install_managed replaces its own file and reports an unchanged one" {
  printf '# managed by glimly setup.sh\nold\n' >"$BATS_TEST_TMPDIR/ours"
  printf '# managed by glimly setup.sh\nnew\n' >"$BATS_TEST_TMPDIR/new"
  install_managed "$BATS_TEST_TMPDIR/new" "$BATS_TEST_TMPDIR/ours" 644
  [ "$INSTALL_CHANGED" = true ]
  install_managed "$BATS_TEST_TMPDIR/new" "$BATS_TEST_TMPDIR/ours" 644
  [ "$INSTALL_CHANGED" = false ]
  grep -qx new "$BATS_TEST_TMPDIR/ours"
}

@test "autostart: Glimly's line is added once" {
  ours="$HOME/.local/bin/glimly-kiosk &"
  printf 'swayidle -w &\n' >"$BATS_TEST_TMPDIR/autostart"
  render_autostart "$BATS_TEST_TMPDIR/autostart" "$ours" false >"$BATS_TEST_TMPDIR/once"
  render_autostart "$BATS_TEST_TMPDIR/once" "$ours" false >"$BATS_TEST_TMPDIR/twice"
  cmp -s "$BATS_TEST_TMPDIR/once" "$BATS_TEST_TMPDIR/twice"
  [ "$(grep -cxF "$ours" "$BATS_TEST_TMPDIR/twice")" -eq 1 ]
  grep -qx 'swayidle -w &' "$BATS_TEST_TMPDIR/twice"
}

@test "autostart: another kiosk stops it unless --replace-kiosk, which comments that line out" {
  ours="$HOME/.local/bin/glimly-kiosk &"
  printf '/opt/other/bin/other-kiosk &\n' >"$BATS_TEST_TMPDIR/autostart"
  run render_autostart "$BATS_TEST_TMPDIR/autostart" "$ours" false
  [ "$status" -eq 3 ]
  run render_autostart "$BATS_TEST_TMPDIR/autostart" "$ours" true
  [ "$status" -eq 0 ]
  grep -qx '# disabled by glimly setup.sh: /opt/other/bin/other-kiosk &' <<<"$output"
  grep -qxF "$ours" <<<"$output"
}

@test "install_autostart keeps a .bak and changes nothing without --replace-kiosk" {
  mkdir -p "$HOME/.config/labwc"
  printf '/opt/other/bin/other-kiosk &\n' >"$HOME/.config/labwc/autostart"
  run install_autostart false
  [ "$status" -eq 0 ]
  [[ $output == *'--replace-kiosk'* ]]
  [ "$(cat "$HOME/.config/labwc/autostart")" = '/opt/other/bin/other-kiosk &' ]
  install_autostart true
  grep -qx '/opt/other/bin/other-kiosk &' "$HOME/.config/labwc/autostart.bak"
  grep -q '^# disabled by glimly setup.sh' "$HOME/.config/labwc/autostart"
  before=$(cksum <"$HOME/.config/labwc/autostart")
  install_autostart true
  [ "$(cksum <"$HOME/.config/labwc/autostart")" = "$before" ]
}

@test "cursor environment: our theme once; another theme is kept without --replace-kiosk" {
  printf 'XKB_DEFAULT_LAYOUT=us\n' >"$BATS_TEST_TMPDIR/env"
  render_cursor_env "$BATS_TEST_TMPDIR/env" false >"$BATS_TEST_TMPDIR/once"
  render_cursor_env "$BATS_TEST_TMPDIR/once" false >"$BATS_TEST_TMPDIR/twice"
  cmp -s "$BATS_TEST_TMPDIR/once" "$BATS_TEST_TMPDIR/twice"
  [ "$(grep -c '^XCURSOR_THEME=glimly-blank$' "$BATS_TEST_TMPDIR/twice")" -eq 1 ]
  grep -qx 'XKB_DEFAULT_LAYOUT=us' "$BATS_TEST_TMPDIR/twice"
  printf 'XCURSOR_THEME=other-blank\n' >"$BATS_TEST_TMPDIR/env"
  run render_cursor_env "$BATS_TEST_TMPDIR/env" false
  [ "$status" -eq 3 ]
}

@test "blank cursor is a one-pixel Xcursor file" {
  write_blank_cursor "$BATS_TEST_TMPDIR/left_ptr"
  [ "$(wc -c <"$BATS_TEST_TMPDIR/left_ptr")" -eq 68 ]
  [ "$(head -c 4 "$BATS_TEST_TMPDIR/left_ptr")" = Xcur ]
}

@test "install_timers twice: same units, no extras; a dropped off time removes its timer" {
  units="$HOME/.config/systemd/user"
  printf 'weekday on 06:30\nweekday off 23:00\nweekday reboot 06:20\nweekend on 08:00\nweekend off 23:00\nweekend reboot 07:50\n' |
    render_timers "$BATS_TEST_TMPDIR/r1"
  install_timers "$BATS_TEST_TMPDIR/r1" "$units"
  first=$(checksum "$units")
  install_timers "$BATS_TEST_TMPDIR/r1" "$units"
  [ "$(checksum "$units")" = "$first" ]
  [ "$(ls "$units" | wc -l)" -eq 7 ]
  [ -f "$units/glimly-update.timer" ]
  [ -f "$units/glimly-screen@.service" ]

  printf 'weekday on 06:30\nweekday reboot 06:20\nweekend on 08:00\nweekend reboot 07:50\n' |
    render_timers "$BATS_TEST_TMPDIR/r2"
  install_timers "$BATS_TEST_TMPDIR/r2" "$units"
  [ ! -e "$units/glimly-screen-weekday-off.timer" ]
  [ ! -e "$units/glimly-screen-weekend-off.timer" ]
  grep -q 'disable --now glimly-screen-weekday-off.timer' "$CALLS"
}

@test "install_timers leaves a same-named timer it did not write" {
  units="$HOME/.config/systemd/user"
  mkdir -p "$units"
  printf '[Timer]\nOnCalendar=daily\n' >"$units/glimly-screen-weekday-off.timer"
  printf 'weekday on 06:30\n' | render_timers "$BATS_TEST_TMPDIR/r"
  install_timers "$BATS_TEST_TMPDIR/r" "$units"
  grep -qx 'OnCalendar=daily' "$units/glimly-screen-weekday-off.timer"
}

@test "invalid glimly.yaml: exit 2 with the error, before kiosk, Samba or timers are touched" {
  glimly_cli() {
    echo 'glimly-cli: config: schedule: needs at least one of morning, day, evening, windDown, off' >&2
    return 2
  }
  for step in set_timezone install_kiosk install_cursor install_samba install_timers install_reboot_cron start_stack; do
    eval "$step() { echo $step >>\"$CALLS\"; }"
  done
  run configure false
  [ "$status" -eq 2 ]
  [[ $output == *'schedule: needs at least one'* ]]
  [ ! -s "$CALLS" ]
}

@test "valid glimly.yaml: every step runs, timers before the stack starts" {
  glimly_cli() {
    case $1 in
      timers) printf 'weekday on 06:30\nweekday reboot 06:20\n' ;;
      display) printf 'output=HDMI-A-1\nmode=2560x1440\n' ;;
      share) printf 'guest=false\nconfigShare=false\n' ;;
      timezone) printf 'timezone=America/Chicago\n' ;;
    esac
  }
  for step in set_timezone install_kiosk install_cursor install_samba install_timers install_reboot_cron start_stack; do
    eval "$step() { echo $step >>\"$CALLS\"; }"
  done
  run configure false
  [ "$status" -eq 0 ]
  [ "$(tr '\n' ' ' <"$CALLS")" = 'set_timezone install_kiosk install_cursor install_samba install_timers install_reboot_cron start_stack ' ]
}

@test "a CLI answer outside the expected shape is rejected, not used" {
  glimly_cli() {
    case $1 in
      timers) printf 'weekday on 06:30\n' ;;
      display) printf 'output=$(reboot)\nmode=2560x1440\n' ;;
      share) printf 'guest=false\nconfigShare=false\n' ;;
      timezone) printf 'timezone=America/Chicago\n' ;;
    esac
  }
  run load_device_config
  [ "$status" -eq 2 ]
  [[ $output == *'display'* ]]
}

@test ".env holds the container user and the base folder" {
  run render_env 1000 1000 /home/u/glimly
  head -n 1 <<<"$output" | grep -q 'managed by glimly setup.sh'
  grep -qx 'GLIMLY_UID=1000' <<<"$output"
  grep -qx 'GLIMLY_GID=1000' <<<"$output"
  grep -qx 'GLIMLY_DIR=/home/u/glimly' <<<"$output"
}

@test "release picks the Chromium package; unknown release is refused" {
  printf 'PRETTY_NAME="Debian GNU/Linux 13 (trixie)"\nVERSION_CODENAME=trixie\n' >"$BATS_TEST_TMPDIR/os-release"
  [ "$(os_codename "$BATS_TEST_TMPDIR/os-release")" = trixie ]
  [ "$(chromium_packages trixie)" = chromium ]
  [ "$(chromium_packages bookworm)" = 'chromium chromium-browser' ]
  run chromium_packages bullseye
  [ "$status" -ne 0 ]
  [ "$(docker_apt_source arm64 trixie)" = 'deb [arch=arm64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian trixie stable' ]
}

@test "--help prints usage without touching anything" {
  run "$ROOT/setup.sh" --help
  [ "$status" -eq 0 ]
  [[ $output == *'share-user add'* ]]
  [[ $output == *'--replace-kiosk'* ]]
}

@test "kiosk launcher opens 127.0.0.1:8080 (not localhost) on the configured output" {
  run render_kiosk_launcher /usr/bin/chromium HDMI-A-2 1920x1080
  [ "$status" -eq 0 ]
  [[ $output == *'/usr/bin/chromium --kiosk http://127.0.0.1:8080 '* ]]
  [[ $output == *'curl -fsS -o /dev/null --max-time 2 http://127.0.0.1:8080/api/health'* ]]
  [[ $output == *'OUTPUT=HDMI-A-2'* ]]
  [[ $output == *'wlr-randr --output "$OUTPUT" --mode 1920x1080'* ]]
  [[ $output != *localhost* ]]
  # A clean profile of its own on every start (glimly-kiosk-reload matches it), and no tight restart loop.
  [[ $output == *'PROFILE="$HOME/.cache/glimly-kiosk"'* ]]
  [[ $output == *'--disk-cache-size=104857600'* ]]
  [[ $output == *'rm -rf "$PROFILE"'* ]]
  [[ $output == *'--user-data-dir="$PROFILE"'* ]]
  [[ $output == *$'\n  sleep 5\ndone'* ]]
  bash -n <<<"$output"
  run render_screen_script HDMI-A-2 1920x1080
  [[ $output == *'OUTPUT=HDMI-A-2'* ]]
  bash -n <<<"$output"
}

# fake_randr LISTING: a wlr-randr stub that prints LISTING when asked to list and records any other call.
fake_randr() {
  printf '%s\n' "$1" >"$BATS_TEST_TMPDIR/randr-listing"
  cat >"$BATS_TEST_TMPDIR/bin/wlr-randr" <<EOF
#!/usr/bin/env bash
if [[ \$# -eq 0 ]]; then cat "$BATS_TEST_TMPDIR/randr-listing"; else printf 'wlr-randr %s\\n' "\$*" >>"$CALLS"; fi
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/wlr-randr"
  render_screen_script "$2" 1920x1080 >"$BATS_TEST_TMPDIR/glimly-screen"
  render_kiosk_launcher /bin/false "$2" 1920x1080 | sed -n '/^OUTPUT=/,/^if \[\[ -n/p' >"$BATS_TEST_TMPDIR/kiosk-head"
}

LABWC_LISTING='NOOP-1 "Headless output 2"
  Enabled: yes
HDMI-A-2 "Some Monitor (HDMI-A-2)"
  Make: Some
  Enabled: no
  Modes:
    1920x1080 px, 60.000000 Hz (preferred, current)'

@test "display output auto: the screen script and launcher find the monitor on whichever port it is" {
  fake_randr "$LABWC_LISTING" auto
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" run bash "$BATS_TEST_TMPDIR/glimly-screen" off
  [ "$status" -eq 0 ]
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" run bash "$BATS_TEST_TMPDIR/glimly-screen" on
  [ "$status" -eq 0 ]
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" run bash "$BATS_TEST_TMPDIR/kiosk-head"
  [ "$status" -eq 0 ]
  [ "$(cat "$CALLS")" = 'wlr-randr --output HDMI-A-2 --off
wlr-randr --output HDMI-A-2 --on --mode 1920x1080
wlr-randr --output HDMI-A-2 --mode 1920x1080' ]

  # The cable moved to the other port: same scripts, no new setup.
  : >"$CALLS"
  fake_randr "${LABWC_LISTING//HDMI-A-2/HDMI-A-1}" auto
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" run bash "$BATS_TEST_TMPDIR/glimly-screen" on
  [ "$(cat "$CALLS")" = 'wlr-randr --output HDMI-A-1 --on --mode 1920x1080' ]
}

@test "display output auto with no monitor: glimly-screen fails loudly and touches nothing" {
  fake_randr 'NOOP-1 "Headless output 2"
  Enabled: yes' auto
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" run bash "$BATS_TEST_TMPDIR/glimly-screen" off
  [ "$status" -eq 1 ]
  [[ $output == *'no monitor found'* ]]
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" run bash "$BATS_TEST_TMPDIR/kiosk-head"
  [ "$status" -eq 0 ]
  [ ! -s "$CALLS" ]
}

@test "a named display output is used as written, even when another monitor is listed first" {
  fake_randr "$LABWC_LISTING" HDMI-A-1
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" run bash "$BATS_TEST_TMPDIR/glimly-screen" off
  [ "$status" -eq 0 ]
  [ "$(cat "$CALLS")" = 'wlr-randr --output HDMI-A-1 --off' ]
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" run bash "$BATS_TEST_TMPDIR/glimly-screen" sideways
  [ "$status" -eq 2 ]
}
