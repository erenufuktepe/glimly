#!/usr/bin/env bats
# setup.sh on a shared machine: it never replaces another Docker engine, never gives an existing account a share
# password, notices when lightdm.conf overrides its autologin, and reloads the kiosk after starting the stack.
# sudo, docker and the reload hook are stubs that only record their calls.

setup() {
  export HOME="$BATS_TEST_TMPDIR/user" USER=kiosk
  mkdir -p "$HOME" "$BATS_TEST_TMPDIR/bin"
  ROOT="$BATS_TEST_DIRNAME/../.."
  export GLIMLY_DIR="$HOME/glimly"
  CALLS="$BATS_TEST_TMPDIR/calls"
  : >"$CALLS"
  stub sudo
  stub docker
  stub reload
  stub curl
  export CURL="$BATS_TEST_TMPDIR/bin/curl" HEALTH_WAIT=1
  export SUDO="$BATS_TEST_TMPDIR/bin/sudo" DOCKER="$BATS_TEST_TMPDIR/bin/docker"
  export KIOSK_RELOAD="$BATS_TEST_TMPDIR/bin/reload"
  # shellcheck source=/dev/null
  source "$ROOT/setup.sh"
  listening_sockets() { :; }
}

# stub NAME: a command that records "NAME args" and exits with $BATS_TEST_TMPDIR/NAME.rc (default 0).
stub() {
  printf '#!/usr/bin/env bash\nprintf "%s %%s\\n" "$*" >>"%s"\nrc=%s/%s.rc\nif [[ -f $rc ]]; then exit "$(cat "$rc")"; fi\n' \
    "$1" "$CALLS" "$BATS_TEST_TMPDIR" "$1" >"$BATS_TEST_TMPDIR/bin/$1"
  chmod +x "$BATS_TEST_TMPDIR/bin/$1"
}
calls() { grep -c -- "$1" "$CALLS" || true; }

# --- Docker -----------------------------------------------------------------------------------------------

@test "docker plan: never an engine install when docker is there" {
  [ "$(docker_plan false false none trixie)" = install-engine ]
  [ "$(docker_plan true true docker.io bookworm)" = ok ]
  [ "$(docker_plan true false docker-ce bookworm)" = 'install docker-compose-plugin' ]
  [ "$(docker_plan true false docker.io trixie)" = 'install docker-compose' ]
  [ "$(docker_plan true false docker.io bookworm)" = stop ]
  [ "$(docker_plan true false other trixie)" = stop ]
}

@test "Debian's docker.io without compose on bookworm: stops, installs nothing" {
  docker_present() { true; }
  compose_present() { false; }
  pkg_installed() { [[ $1 == docker.io ]]; }
  run ensure_docker bookworm
  [ "$status" -ne 0 ]
  [[ $output == *'will not replace this Docker'* ]]
  [ "$(calls 'apt-get')" -eq 0 ]
}

@test "Debian's docker.io without compose on trixie: only Debian's docker-compose is added" {
  docker_present() { true; }
  compose_present() { grep -q 'install -y -qq docker-compose$' "$CALLS"; }
  pkg_installed() { [[ $1 == docker.io ]]; }
  in_group() { true; }
  run ensure_docker trixie
  [ "$status" -eq 0 ]
  [ "$(calls 'sudo apt-get install -y -qq docker-compose')" -eq 1 ]
  [ "$(calls 'docker-ce')" -eq 0 ]
  [ "$(calls 'containerd')" -eq 0 ]
}

@test "docker and compose both there: nothing installed" {
  docker_present() { true; }
  compose_present() { true; }
  pkg_installed() { [[ $1 == docker.io ]]; }
  in_group() { true; }
  run ensure_docker bookworm
  [ "$status" -eq 0 ]
  [ ! -s "$CALLS" ]
}

@test "no docker but Debian's containerd or runc: stops before adding Docker's repository" {
  dpkg() { echo arm64; }
  for pkg in containerd runc; do
    : >"$CALLS"
    eval "pkg_installed() { [[ \$1 == $pkg ]]; }"
    run install_docker trixie
    [ "$status" -ne 0 ]
    [[ $output == *"Debian's $pkg package is installed"* ]]
    [ ! -s "$CALLS" ]
  done
}

# --- Share logins -------------------------------------------------------------------------------------------

# Accounts on the pretend Pi: kiosk (the desktop user), postgres (a service), glimly (a share login).
fake_accounts() {
  id() {
    case "$1:${2:-}" in
      -u:kiosk | -u:postgres | -u:glimly) echo 1001 ;;
      -nG:kiosk) echo 'kiosk sudo docker' ;;
      -nG:postgres) echo 'postgres ssl-cert' ;;
      -nG:glimly) echo 'glimly-share' ;;
      -u:*) return 1 ;;
      *) command id "$@" ;;
    esac
  }
  getent() { [[ $2 == glimly-share ]]; }
}

@test "share login state: new, ours (in glimly-share) or foreign" {
  fake_accounts
  [ "$(share_login_state alex)" = new ]
  [ "$(share_login_state glimly)" = ours ]
  [ "$(share_login_state postgres)" = foreign ]
  [ "$(share_login_state kiosk)" = foreign ]
}

@test "share-user add refuses another service's account and the desktop user, changing nothing" {
  fake_accounts
  for name in postgres kiosk; do
    run share_user_add "$name"
    [ "$status" -ne 0 ]
    [[ $output == *"'$name' is already an account on this Pi"* ]]
  done
  [ ! -s "$CALLS" ]
}

@test "share-user add for a new name: a no-home system user in glimly-share" {
  fake_accounts
  run share_user_add alex
  [ "$status" -eq 0 ]
  [ "$(calls 'sudo adduser --system --no-create-home --ingroup glimly-share alex')" -eq 1 ]
  [ "$(calls usermod)" -eq 0 ]
}

@test "an existing glimly share login with a password is left as it is" {
  fake_accounts
  run ensure_share_login glimly
  [ "$status" -eq 0 ]
  [ "$(calls adduser)" -eq 0 ]
  [ "$(calls smbpasswd)" -eq 0 ]
  [[ $output == *'already has a password'* ]]
}

# --- lightdm autologin -------------------------------------------------------------------------------------

show_config() {
  printf '[Seat:*]\n'
  printf '%s\n' "$@"
  printf '[Seat:seat1]\nC  autologin-user=bob\n[LightDM]\nB  logind-check-graphical=true\n'
  printf 'Sources:\nA  /etc/lightdm/lightdm.conf\nB  /usr/share/lightdm/lightdm.conf.d/50-pi.conf\n'
}

@test "autologin check: our drop-in in effect" {
  run autologin_check kiosk < <(show_config 'D  autologin-user=kiosk' 'D  autologin-session=rpd-labwc' \
    'B  user-session=rpd-labwc')
  [ "$status" -eq 0 ]
  # autologin-session wins over user-session.
  run autologin_check kiosk < <(show_config 'A  autologin-user=kiosk' 'A  user-session=LXDE-pi-wayfire' \
    'D  autologin-session=LXDE-pi-labwc')
  [ "$status" -eq 0 ]
}

@test "autologin check: lightdm.conf logs in another user (left alone)" {
  run autologin_check kiosk < <(show_config 'A  autologin-user=alice' 'A  autologin-session=LXDE-pi-labwc')
  [ "$status" -eq 1 ]
  [[ $output == *'logs in alice automatically, not kiosk'* ]]
}

@test "autologin check: wayfire session or no autologin is fixable" {
  run autologin_check kiosk < <(show_config 'A  autologin-user=kiosk' 'A  user-session=LXDE-pi-wayfire')
  [ "$status" -eq 2 ]
  [[ $output == *"'LXDE-pi-wayfire' session, not labwc"* ]]
  run autologin_check kiosk < <(show_config 'B  user-session=rpd-labwc')
  [ "$status" -eq 2 ]
  [[ $output == *'no automatic login'* ]]
}

@test "ensure_autologin: a fixable problem goes to raspi-config, then is checked again" {
  lightdm_config() {
    if grep -q do_wayland "$CALLS"; then
      show_config 'A  autologin-user=kiosk' 'A  autologin-session=LXDE-pi-labwc'
    else
      show_config 'A  autologin-user=kiosk' 'A  user-session=LXDE-pi-wayfire'
    fi
  }
  has_raspi_config() { true; }
  raspi_config() { echo "raspi-config $*" >>"$CALLS"; }
  ensure_autologin
  [ -z "$AUTOLOGIN_PROBLEM" ]
  [ "$(calls 'raspi-config do_boot_behaviour B4')" -eq 1 ]
  [ "$(calls 'raspi-config do_wayland W3')" -eq 1 ]
}

@test "ensure_autologin: another user's autologin is never changed, and the summary is warned" {
  lightdm_config() { show_config 'A  autologin-user=alice' 'A  autologin-session=LXDE-pi-labwc'; }
  has_raspi_config() { true; }
  raspi_config() { echo "raspi-config $*" >>"$CALLS"; }
  ensure_autologin 2>"$BATS_TEST_TMPDIR/err"
  [[ $AUTOLOGIN_PROBLEM == *'alice'* ]]
  grep -q 'leaves that alone' "$BATS_TEST_TMPDIR/err"
  [ "$(calls raspi-config)" -eq 0 ]
}

@test "ensure_autologin: no raspi-config and still wrong: the problem is reported" {
  lightdm_config() { show_config 'A  autologin-user=kiosk' 'A  user-session=LXDE-pi-wayfire'; }
  has_raspi_config() { false; }
  ensure_autologin 2>"$BATS_TEST_TMPDIR/err"
  [[ $AUTOLOGIN_PROBLEM == *'wayfire'* ]]
  grep -q 'will not start on its own' "$BATS_TEST_TMPDIR/err"
}

# --- Starting the stack -------------------------------------------------------------------------------------

@test "start_stack: compose up, then the kiosk reload" {
  run start_stack
  [ "$status" -eq 0 ]
  [ "$(sed -n 1p "$CALLS")" = "docker compose -f $GLIMLY_DIR/app/compose.yaml up -d" ]
  [ "$(sed -n 2p "$CALLS")" = "reload " ]
}

@test "start_stack: a failing reload is only a warning" {
  echo 1 >"$BATS_TEST_TMPDIR/reload.rc"
  run start_stack
  [ "$status" -eq 0 ]
  [[ $output == *'could not reload the kiosk page'* ]]
}

@test "start_stack: no reload when compose up fails" {
  echo 1 >"$BATS_TEST_TMPDIR/docker.rc"
  run start_stack
  [ "$status" -ne 0 ]
  [ "$(calls reload)" -eq 0 ]
}

# --- Port 8080 and the first answer -------------------------------------------------------------------------

@test "start_stack: something else on 8080 stops setup before compose up" {
  for address in 127.0.0.1 0.0.0.0 '*' '[::]'; do
    : >"$CALLS"
    eval "listening_sockets() { echo 'LISTEN 0 511 $address:8080 0.0.0.0:*'; }"
    run start_stack
    [ "$status" -ne 0 ]
    [[ $output == *'something else already listens on port 8080'* ]]
    [ "$(calls ' up -d')" -eq 0 ]
  done
}

@test "start_stack: our own running container, or a listener on another address, is fine" {
  listening_sockets() { echo 'LISTEN 0 511 192.0.2.1:8080 0.0.0.0:*'; }
  run start_stack
  [ "$status" -eq 0 ]
  # `compose ps` answering with an id means the listener is ours.
  printf '#!/usr/bin/env bash\nprintf "docker %%s\\n" "$*" >>"%s"\n[[ $* != *" ps "* ]] || echo c0ffee\n' "$CALLS" >"$DOCKER"
  listening_sockets() { echo 'LISTEN 0 511 127.0.0.1:8080 0.0.0.0:*'; }
  run start_stack
  [ "$status" -eq 0 ]
  [ "$(calls 'ps -q --status running glimly')" -eq 1 ]
}

@test "start_stack: waits for /api/health and only warns when it never answers" {
  run start_stack
  [ "$status" -eq 0 ]
  [ "$(calls 'curl .*http://127.0.0.1:8080/api/health')" -eq 1 ]
  [[ $output != *'does not answer'* ]]
  echo 7 >"$BATS_TEST_TMPDIR/curl.rc"
  run start_stack
  [ "$status" -eq 0 ]
  [[ $output == *'does not answer'* ]]
}

# --- Screen blanking ----------------------------------------------------------------------------------------

@test "blanking: turned off through raspi-config, silently" {
  has_raspi_config() { true; }
  raspi_config() { echo "raspi-config $*" >>"$CALLS"; }
  run ensure_no_blanking
  [ "$status" -eq 0 ]
  [ "$(calls 'raspi-config do_blanking 1')" -eq 1 ]
  [[ $output != *'may blank'* ]]
}

@test "blanking: no raspi-config, or it fails, warns" {
  has_raspi_config() { false; }
  run ensure_no_blanking
  [ "$status" -eq 0 ]
  [[ $output == *'the screen may blank'* ]]
  has_raspi_config() { true; }
  raspi_config() { return 1; }
  run ensure_no_blanking
  [ "$status" -eq 0 ]
  [[ $output == *'the screen may blank'* ]]
}

@test "blanking: an idle line left in labwc's autostart warns, a commented one does not" {
  has_raspi_config() { true; }
  raspi_config() { :; }
  mkdir -p "$HOME/.config/labwc"
  echo '# swayidle -w timeout 600 &' >"$HOME/.config/labwc/autostart"
  run ensure_no_blanking
  [[ $output != *'may blank'* ]]
  echo "swayidle -w timeout 600 'wlopm --off *' &" >>"$HOME/.config/labwc/autostart"
  run ensure_no_blanking
  [[ $output == *'the screen may blank'* ]]
}

# --- Autologin drop-in --------------------------------------------------------------------------------------

@test "autologin drop-in: not installed when another user logs in automatically" {
  lightdm_config() { show_config 'B  autologin-user=alice' 'B  autologin-session=rpd-labwc'; }
  install_managed() { echo "install_managed $2" >>"$CALLS"; }
  has_raspi_config() { true; }
  raspi_config() { echo "raspi-config $*" >>"$CALLS"; }
  install_autologin "$BATS_TEST_TMPDIR/tmp" rpd-labwc 2>"$BATS_TEST_TMPDIR/err"
  [[ $AUTOLOGIN_PROBLEM == *'alice'* ]]
  grep -q 'leaves that alone' "$BATS_TEST_TMPDIR/err"
  [ ! -s "$CALLS" ]
}

@test "autologin drop-in: installed when nobody else is set to log in" {
  lightdm_config() {
    if grep -q install_managed "$CALLS"; then
      show_config 'D  autologin-user=kiosk' 'D  autologin-session=rpd-labwc'
    else
      show_config 'B  user-session=rpd-labwc'
    fi
  }
  install_managed() { echo "install_managed $2" >>"$CALLS"; }
  in_group() { true; }
  getent() { true; }
  install_autologin "$BATS_TEST_TMPDIR/tmp" rpd-labwc
  [ "$(calls 'install_managed /etc/lightdm/lightdm.conf.d/50-glimly-autologin.conf')" -eq 1 ]
  [ -z "$AUTOLOGIN_PROBLEM" ]
}
