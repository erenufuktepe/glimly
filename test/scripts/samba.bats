#!/usr/bin/env bats
# host/lib/samba.sh: the Samba config setup.sh renders and the guard against other services' shares.

setup() {
  export HOME="$BATS_TEST_TMPDIR/user"
  mkdir -p "$HOME"
  ROOT="$BATS_TEST_DIRNAME/../.."
  # shellcheck source=/dev/null
  source "$ROOT/host/lib/common.sh"
  # shellcheck source=/dev/null
  source "$ROOT/host/lib/samba.sh"
  TEMPLATE="$ROOT/host/templates/glimly.smb.conf"
}

render() { render_smb_conf "$TEMPLATE" /home/u/glimly pi pi "$1" "$2"; }
# The lines of section $1 in $output, from its header to the next one.
section() { awk -v name="[$1]" '/^\[/ { on = ($0 == name) } on' <<<"$output"; }

@test "password only, no config share: [photos] for the share group, no [config]" {
  run render false false
  [ "$status" -eq 0 ]
  head -n 1 <<<"$output" | grep -q 'managed by glimly setup.sh'
  section photos | grep -qx '   path = /home/u/glimly/photos'
  section photos | grep -qx '   valid users = @glimly-share'
  section photos | grep -qx '   force user = pi'
  [[ $output != *'guest ok'* ]]
  [[ $output != *'[config]'* ]]
  [[ $output != *$'\n?'* ]]
}

@test "guest on: guest ok = yes and no valid users on [photos]" {
  run render true false
  [ "$status" -eq 0 ]
  section photos | grep -qx '   guest ok = yes'
  [[ $output != *'valid users'* ]]
}

@test "config share on: [config] for the first login only, never guest" {
  run render true true
  [ "$status" -eq 0 ]
  section config | grep -qx '   path = /home/u/glimly/config'
  section config | grep -qx '   valid users = glimly'
  section config | grep -qx '   create mask = 0600'
  [[ $(section config) != *'guest ok'* ]]
  section photos | grep -qx '   guest ok = yes'
}

@test "config share on, guest off: both shares need a login" {
  run render false true
  [ "$status" -eq 0 ]
  section photos | grep -qx '   valid users = @glimly-share'
  section config | grep -qx '   valid users = glimly'
}

@test "share names already used in smb.conf are reported" {
  printf '[global]\n   workgroup = WORKGROUP\n[Photos]\n   path = /srv/other\n' >"$BATS_TEST_TMPDIR/smb.conf"
  run smb_conflicts "$BATS_TEST_TMPDIR/smb.conf"
  [ "$status" -eq 0 ]
  [ "$output" = "photos" ]
}

@test "no clash with the stock smb.conf" {
  printf '[global]\n   workgroup = WORKGROUP\n[homes]\n   browseable = no\ninclude = /etc/samba/glimly.conf\n' \
    >"$BATS_TEST_TMPDIR/smb.conf"
  run smb_conflicts "$BATS_TEST_TMPDIR/smb.conf"
  [ "$status" -eq 1 ]
  [ -z "$output" ]
}

@test "share-user names are checked" {
  run valid_login alex
  [ "$status" -eq 0 ]
  run valid_login 'Alex Smith'
  [ "$status" -ne 0 ]
  run valid_login 'x;rm'
  [ "$status" -ne 0 ]
  run valid_login root
  [ "$status" -ne 0 ]
}
