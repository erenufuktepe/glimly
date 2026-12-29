#!/usr/bin/env bash
# The kiosk: desktop autologin on labwc, Chromium on the Glimly page (restarted if it exits), and the screen
# on/off script the glimly-screen@ timers call. The page is on 127.0.0.1: Chromium's `localhost` may try ::1,
# which the server does not listen on.

KIOSK_URL=http://127.0.0.1:8080
BIN_DIR="$HOME/.local/bin"
LABWC_DIR="$HOME/.config/labwc"
AUTOLOGIN_CONF=/etc/lightdm/lightdm.conf.d/50-glimly-autologin.conf

# render_output_lookup OUTPUT: script lines that set OUTPUT. auto takes the first monitor wlr-randr lists, on every
# run, so moving the cable to the other port needs no new setup. A monitor that is turned off stays listed; labwc's
# NOOP and HEADLESS placeholders are skipped. OUTPUT is empty when no monitor is connected.
render_output_lookup() {
  printf 'OUTPUT=%q\n' "$1"
  cat <<'EOF'
if [[ $OUTPUT == auto ]]; then
  OUTPUT=$(wlr-randr 2>/dev/null | awk '/^[^[:space:]]/ && $1 !~ /^(NOOP|HEADLESS)-/ { print $1; exit }')
fi
EOF
}

# render_kiosk_launcher CHROMIUM OUTPUT MODE: ~/.local/bin/glimly-kiosk on stdout.
render_kiosk_launcher() {
  cat <<EOF
#!/usr/bin/env bash
# $MANAGED: rewritten on every run.
# Keeps Chromium on the Glimly page; if it ever exits (or glimly-kiosk-reload stops it), it comes back on a
# clean profile, so it never offers to restore a crashed session.
$(render_output_lookup "$2")
if [[ -n \$OUTPUT ]]; then wlr-randr --output "\$OUTPUT" --mode $(printf %q "$3") || true; fi
# On disk: the /run tmpfs is too small for a day of photos in Chromium's cache. Same path in glimly-kiosk-reload.
PROFILE="\$HOME/.cache/glimly-kiosk"
while true; do
  # Wait (up to 2 minutes) for the server, so a load right after a restart does not land on an error page.
  for _ in \$(seq 60); do
    curl -fsS -o /dev/null --max-time 2 $KIOSK_URL/api/health && break
    sleep 2
  done
  rm -rf "\$PROFILE"
  $(printf %q "$1") --kiosk $KIOSK_URL \\
    --user-data-dir="\$PROFILE" \\
    --disk-cache-size=104857600 \\
    --ozone-platform=wayland \\
    --noerrdialogs --disable-infobars --no-first-run \\
    --disable-session-crashed-bubble --disable-features=Translate \\
    --check-for-update-interval=31536000 --password-store=basic
  sleep 5
done
EOF
}

# render_screen_script OUTPUT MODE: ~/.local/bin/glimly-screen on stdout.
render_screen_script() {
  cat <<EOF
#!/usr/bin/env bash
# $MANAGED: rewritten on every run.
# glimly-screen on|off: powers the display from the glimly-screen@ user timers, outside the desktop session.
export XDG_RUNTIME_DIR="\${XDG_RUNTIME_DIR:-/run/user/\$(id -u)}"
export WAYLAND_DISPLAY="\${WAYLAND_DISPLAY:-wayland-0}"
case "\${1:-}" in
  on | off) ;;
  *) echo "usage: glimly-screen on|off" >&2; exit 2 ;;
esac
$(render_output_lookup "$1")
if [[ -z \$OUTPUT ]]; then
  echo "glimly-screen: no monitor found (wlr-randr lists none)" >&2
  exit 1
fi
if [[ \$1 == on ]]; then
  wlr-randr --output "\$OUTPUT" --on --mode $(printf %q "$2")
else
  wlr-randr --output "\$OUTPUT" --off
fi
EOF
}

# render_autologin USER [SESSION]: the lightdm drop-in on stdout.
render_autologin() {
  printf '# %s: boots to the desktop, logged in, for the kiosk.\n' "$MANAGED"
  printf '[Seat:*]\nautologin-user=%s\nautologin-user-timeout=0\n' "$1"
  if [[ -n ${2:-} ]]; then printf 'autologin-session=%s\n' "$2"; fi
}

# render_autostart FILE OUR_LINE REPLACE: FILE with OUR_LINE added once, on stdout. Another kiosk's line returns
# 3 (output incomplete) unless REPLACE is true, which comments that line out instead.
render_autostart() {
  local file=$1 ours=$2 replace=$3 line trimmed found=false other=false
  if [[ -f $file ]]; then
    while IFS= read -r line || [[ -n $line ]]; do
      if [[ $line == "$ours" ]]; then
        [[ $found == true ]] || printf '%s\n' "$line"
        found=true
        continue
      fi
      trimmed=${line#"${line%%[![:space:]]*}"}
      if [[ $trimmed != \#* && $trimmed == *kiosk* ]]; then
        other=true
        if [[ $replace == true ]]; then
          printf '# disabled by glimly setup.sh: %s\n' "$line"
          continue
        fi
      fi
      printf '%s\n' "$line"
    done <"$file"
  fi
  if [[ $other == true && $replace != true ]]; then return 3; fi
  if [[ $found != true ]]; then printf '%s\n' "$ours"; fi
}

# install_autostart REPLACE: adds the launcher to labwc's user autostart (a new file there replaces the system
# one, so no panel starts behind the page). Never edits another kiosk's line without REPLACE; keeps a .bak.
install_autostart() {
  local replace=$1 file="$LABWC_DIR/autostart" tmp status=0
  mkdir -p "$LABWC_DIR"
  tmp=$(mktemp)
  render_autostart "$file" "$BIN_DIR/glimly-kiosk &" "$replace" >"$tmp" || status=$?
  if ((status == 3)); then
    rm -f "$tmp"
    warn "$file already starts another kiosk; Glimly's kiosk was NOT added. Stop the other kiosk, or re-run" \
      "with --replace-kiosk to comment its line out (a copy is kept as autostart.bak)."
    # shellcheck disable=SC2034 # read by setup.sh's summary
    KIOSK_SKIPPED=true
    return 0
  fi
  ((status == 0)) || die "could not read $file"
  if [[ -f $file ]] && cmp -s "$tmp" "$file"; then
    rm -f "$tmp"
    return 0
  fi
  [[ -f $file ]] && cp -p "$file" "$file.bak"
  mv -f "$tmp" "$file"
  chmod 644 "$file"
}

# autologin_check USER < `lightdm --show-config`: exit 0 when lightdm's effective [Seat:*] settings (lightdm.conf
# is read after lightdm.conf.d, so it can override our drop-in) log USER in to a labwc session. Otherwise prints
# the problem and exits 1 (another user logs in automatically: never changed) or 2 (fixable).
autologin_check() {
  local user=$1 line section='' auto_user='' auto_session='' user_session='' session
  while IFS= read -r line || [[ -n $line ]]; do
    if [[ $line == Sources:* ]]; then break; fi
    line=${line#"${line%%[![:space:]]*}"}
    if [[ $line =~ ^\[(.*)\]$ ]]; then
      section=${BASH_REMATCH[1]}
      continue
    fi
    # Key lines start with the letter of the file they came from: "A  autologin-user=pi".
    [[ $section == 'Seat:*' && $line =~ ^([A-Z]+[[:space:]]+)?([a-z-]+)=(.*)$ ]] || continue
    case ${BASH_REMATCH[2]} in
      autologin-user) auto_user=${BASH_REMATCH[3]} ;;
      autologin-session) auto_session=${BASH_REMATCH[3]} ;;
      user-session) user_session=${BASH_REMATCH[3]} ;;
    esac
  done
  session=${auto_session:-$user_session}
  if [[ -n $auto_user && $auto_user != "$user" ]]; then
    printf 'lightdm logs in %s automatically, not %s\n' "$auto_user" "$user"
    return 1
  fi
  if [[ $auto_user != "$user" ]]; then
    printf 'lightdm has no automatic login\n'
    return 2
  fi
  if [[ $session != *labwc* ]]; then
    printf "lightdm starts the '%s' session, not labwc\n" "${session:-default}"
    return 2
  fi
}

lightdm_config() { "$SUDO" lightdm --show-config 2>&1; }
has_raspi_config() { command -v raspi-config >/dev/null 2>&1; }
raspi_config() { "$SUDO" raspi-config nonint "$@"; }

# ensure_autologin: checks what lightdm will really do after our drop-in. A fixable problem goes to raspi-config
# (desktop autologin, labwc), never to a hand edit of lightdm.conf; another user's autologin is left alone.
# Sets AUTOLOGIN_PROBLEM when the kiosk will not start on its own.
ensure_autologin() {
  local out problem rc=0
  AUTOLOGIN_PROBLEM=''
  if ! out=$(lightdm_config); then
    AUTOLOGIN_PROBLEM="could not read lightdm's settings (lightdm --show-config)"
    warn "$AUTOLOGIN_PROBLEM; check that the desktop logs in $USER automatically"
    return 0
  fi
  problem=$(autologin_check "$USER" <<<"$out") || rc=$?
  if ((rc == 2)) && has_raspi_config; then
    note "$problem: asking raspi-config for desktop autologin on labwc"
    raspi_config do_boot_behaviour B4 || true
    raspi_config do_wayland W3 || true
    rc=0
    out=$(lightdm_config) || out=''
    problem=$(autologin_check "$USER" <<<"$out") || rc=$?
  fi
  ((rc == 0)) && return 0
  AUTOLOGIN_PROBLEM=$problem
  if ((rc == 1)); then
    warn "$problem; setup.sh leaves that alone. The kiosk only starts when $USER is the one logged in."
  else
    warn "$problem, so the kiosk will not start on its own. Turn on Desktop Autologin and labwc in sudo raspi-config."
  fi
}

# ensure_no_blanking: the frame's screen goes off on Glimly's timers only, never after idle time.
ensure_no_blanking() {
  local file="$LABWC_DIR/autostart" why=''
  if ! has_raspi_config; then
    why='there is no raspi-config here'
  elif ! raspi_config do_blanking 1; then
    why='raspi-config could not turn screen blanking off'
  fi
  if [[ -f $file ]] && grep -v '^[[:space:]]*#' "$file" | grep -Eiq 'idle|blank'; then
    why="$file has an idle or blanking line"
  fi
  [[ -z $why ]] || warn "$why: the screen may blank when idle. Turn screen blanking off yourself."
}

# install_autologin TMPFILE SESSION: the lightdm drop-in and the autologin group. Looks at lightdm's settings
# first: the drop-in would override another user's autologin set in an earlier-read file, so then nothing is done.
install_autologin() {
  local tmp=$1 session=$2 out problem rc=0
  if out=$(lightdm_config); then
    problem=$(autologin_check "$USER" <<<"$out") || rc=$?
    if ((rc == 1)); then
      AUTOLOGIN_PROBLEM=$problem
      warn "$problem; setup.sh leaves that alone. The kiosk only starts when $USER is the one logged in."
      return 0
    fi
  fi
  render_autologin "$USER" "$session" >"$tmp"
  install_managed "$tmp" "$AUTOLOGIN_CONF" 644 root
  getent group autologin >/dev/null || "$SUDO" groupadd -r autologin
  in_group "$USER" autologin || "$SUDO" usermod -aG autologin "$USER"
  ensure_autologin
}

# install_kiosk OUTPUT MODE REPLACE
install_kiosk() {
  local output=$1 mode=$2 replace=$3 chromium tmp session='' candidate
  chromium=$(command -v chromium || command -v chromium-browser) || die "Chromium is not installed"
  mkdir -p "$BIN_DIR"
  tmp=$(mktemp)
  render_kiosk_launcher "$chromium" "$output" "$mode" >"$tmp"
  install_managed "$tmp" "$BIN_DIR/glimly-kiosk" 755
  render_screen_script "$output" "$mode" >"$tmp"
  install_managed "$tmp" "$BIN_DIR/glimly-screen" 755
  install_autostart "$replace"
  ensure_no_blanking

  if [[ -d /etc/lightdm ]]; then
    # Name the labwc session so lightdm cannot fall back to an X11 one (rpd-labwc or LXDE-pi-labwc on Pi OS).
    for candidate in rpd-labwc LXDE-pi-labwc labwc; do
      if [[ -f /usr/share/wayland-sessions/$candidate.desktop ]]; then
        session=$candidate
        break
      fi
    done
    install_autologin "$tmp" "$session"
  else
    AUTOLOGIN_PROBLEM='no lightdm here'
    warn "no lightdm here: turn on desktop autologin yourself (sudo raspi-config → System → Boot / Auto Login)"
  fi
  [[ $(systemctl get-default) == graphical.target ]] || "$SUDO" systemctl set-default graphical.target
  rm -f "$tmp"
}
