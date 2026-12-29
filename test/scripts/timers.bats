#!/usr/bin/env bats
# host/lib/timers.sh: glimly-cli `timers` lines → systemd user timers and the root reboot cron file.

setup() {
  export HOME="$BATS_TEST_TMPDIR/user"
  mkdir -p "$HOME"
  ROOT="$BATS_TEST_DIRNAME/../.."
  # shellcheck source=/dev/null
  source "$ROOT/host/lib/common.sh"
  # shellcheck source=/dev/null
  source "$ROOT/host/lib/timers.sh"
  OUT="$BATS_TEST_TMPDIR/units"
  mkdir -p "$OUT"
  TIMERS=$'weekday on 06:30\nweekday off 23:00\nweekday reboot 06:20\nweekend on 08:00\nweekend off 23:00\nweekend reboot 07:50'
}

@test "one timer per on/off line, weekdays Mon..Fri and weekends Sat,Sun" {
  run render_timers "$OUT" <<<"$TIMERS"
  [ "$status" -eq 0 ]
  [ "$(ls "$OUT" | sort | tr '\n' ' ')" = "glimly-screen-weekday-off.timer glimly-screen-weekday-on.timer glimly-screen-weekend-off.timer glimly-screen-weekend-on.timer " ]
  grep -qx 'OnCalendar=Mon..Fri 06:30' "$OUT/glimly-screen-weekday-on.timer"
  grep -qx 'Unit=glimly-screen@on.service' "$OUT/glimly-screen-weekday-on.timer"
  grep -qx 'OnCalendar=Mon..Fri 23:00' "$OUT/glimly-screen-weekday-off.timer"
  grep -qx 'Unit=glimly-screen@off.service' "$OUT/glimly-screen-weekday-off.timer"
  grep -qx 'OnCalendar=Sat,Sun 08:00' "$OUT/glimly-screen-weekend-on.timer"
  grep -qx 'OnCalendar=Sat,Sun 23:00' "$OUT/glimly-screen-weekend-off.timer"
  grep -qx 'WantedBy=timers.target' "$OUT/glimly-screen-weekend-off.timer"
  head -n 1 "$OUT/glimly-screen-weekday-on.timer" | grep -q 'managed by glimly setup.sh'
}

@test "a schedule with no off time gets no off timer" {
  run render_timers "$OUT" <<<$'weekday on 06:30\nweekday reboot 06:20\nweekend on 06:30\nweekend reboot 06:20'
  [ "$status" -eq 0 ]
  [ "$(ls "$OUT" | wc -l)" -eq 2 ]
}

@test "a malformed line is an error and nothing is written" {
  run render_timers "$OUT" <<<$'weekday on 06:30\nweekday on 6:30; rm -rf ~'
  [ "$status" -eq 2 ]
  [[ $output == *'unexpected timers line'* ]]
  [ "$(ls "$OUT" | wc -l)" -eq 0 ]
}

@test "prev only belongs on a reboot line" {
  run render_timers "$OUT" <<<'weekday on 06:30 prev'
  [ "$status" -eq 2 ]
}

@test "reboot cron: one root line per day type" {
  run render_cron_reboot <<<"$TIMERS"
  [ "$status" -eq 0 ]
  head -n 1 <<<"$output" | grep -q 'managed by glimly setup.sh'
  grep -qx '20 6 \* \* 1-5 root /sbin/shutdown -r now' <<<"$output"
  grep -qx '50 7 \* \* 0,6 root /sbin/shutdown -r now' <<<"$output"
  [ "$(grep -c shutdown <<<"$output")" -eq 2 ]
}

@test "reboot cron: prev fires the evening before (Sun..Thu, Fri,Sat)" {
  run render_cron_reboot <<<$'weekday on 00:05\nweekday reboot 23:55 prev\nweekend on 00:05\nweekend reboot 23:55 prev'
  [ "$status" -eq 0 ]
  grep -qx '55 23 \* \* 0-4 root /sbin/shutdown -r now' <<<"$output"
  grep -qx '55 23 \* \* 5,6 root /sbin/shutdown -r now' <<<"$output"
}

@test "update timer runs at 03:00 and the service points at the checkout" {
  run render_template "$ROOT/host/templates/glimly-update.timer"
  grep -qx 'OnCalendar=\*-\*-\* 03:00:00' <<<"$output"
  run render_template "$ROOT/host/templates/glimly-update.service" GLIMLY_DIR=/home/u/glimly APP_DIR=/home/u/glimly/app
  grep -qx 'Environment=GLIMLY_DIR=/home/u/glimly' <<<"$output"
  grep -qx 'ExecStart=/home/u/glimly/app/host/glimly-update' <<<"$output"
  [[ $output != *@* ]]
}
