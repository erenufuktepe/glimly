#!/usr/bin/env bash
# The Samba shares: /etc/samba/glimly.conf (ours) plus one include line in smb.conf, and share-only logins.
# [photos] is open to the glimly-share group (or guests when share.guest); [config] only to the first login.
# Passwords live only in Samba's store, asked on the terminal.

SMB_CONF=${SMB_CONF:-/etc/samba/smb.conf}
GLIMLY_SMB_CONF=/etc/samba/glimly.conf
SHARE_GROUP=glimly-share
FIRST_LOGIN=glimly

# render_smb_conf TEMPLATE GLIMLY_DIR OWNER GROUP GUEST CONFIG_SHARE: glimly.conf on stdout.
render_smb_conf() {
  local template=$1 dir=$2 owner=$3 group=$4 guest=$5 config=$6 line
  render_template "$template" PHOTOS_DIR="$dir/photos" CONFIG_DIR="$dir/config" OWNER="$owner" GROUP="$group" |
    while IFS= read -r line; do
      case $line in
        '?guest:'*) if [[ $guest == true ]]; then printf '%s\n' "${line#'?guest:'}"; fi ;;
        '?noguest:'*) if [[ $guest != true ]]; then printf '%s\n' "${line#'?noguest:'}"; fi ;;
        '?config:'*) if [[ $config == true ]]; then printf '%s\n' "${line#'?config:'}"; fi ;;
        *) printf '%s\n' "$line" ;;
      esac
    done
}

# smb_conflicts SMB_CONF: prints our share names that SMB_CONF already defines (true if any).
smb_conflicts() {
  local found
  found=$(sed -nE 's/^[[:space:]]*\[(photos|config)\][[:space:]]*$/\1/Ip' "$1" | tr '[:upper:]' '[:lower:]' | sort -u)
  [[ -n $found ]] || return 1
  printf '%s\n' "$found"
}

# A share login name: lowercase letters, digits, - and _, not a name the system already relies on.
valid_login() {
  [[ $1 =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || return 1
  case $1 in root | daemon | nobody | www-data | sudo | admin) return 1 ;; esac
}

# share_login_state NAME: new (no such account), ours (already a glimly share login: in the share group), or
# foreign (an account of the desktop, a person or another service, which setup.sh never changes).
share_login_state() {
  if ! id -u "$1" >/dev/null 2>&1; then
    printf 'new\n'
  elif in_group "$1" "$SHARE_GROUP"; then
    printf 'ours\n'
  else
    printf 'foreign\n'
  fi
}

# ensure_share_login NAME: a no-home system user in the share group with a Samba password (asked once).
# An existing account that is not a glimly share login is refused: a Samba password would open other shares
# (and [homes]) to it.
ensure_share_login() {
  local name=$1
  valid_login "$name" || die "'$name' is not a usable login name (lowercase letters, digits, - and _)"
  case $(share_login_state "$name") in
    foreign)
      die "'$name' is already an account on this Pi (not a Glimly share login); setup.sh will not give it a share
password. Pick a new name for the share login."
      ;;
    new)
      getent group "$SHARE_GROUP" >/dev/null || "$SUDO" addgroup --system "$SHARE_GROUP" >/dev/null
      "$SUDO" adduser --system --no-create-home --ingroup "$SHARE_GROUP" "$name" >/dev/null
      ;;
  esac
  if "$SUDO" pdbedit -L -u "$name" >/dev/null 2>&1; then
    note "share login $name already has a password"
    return 0
  fi
  [[ -t 0 ]] || die "the share password for $name is asked on the terminal: run setup.sh from an interactive shell"
  note "Choose the network share password for '$name' (used from other computers, not to log in to the Pi):"
  "$SUDO" smbpasswd -a "$name"
}

samba_reload() {
  "$SUDO" smbcontrol all reload-config 2>/dev/null || "$SUDO" systemctl reload smbd
}

# install_samba GUEST CONFIG_SHARE
install_samba() {
  local guest=$1 config=$2 tmp clash shares='[photos]'
  [[ -f $SMB_CONF ]] || die "$SMB_CONF is missing: is the samba package installed?"
  if clash=$(smb_conflicts "$SMB_CONF"); then
    die "$SMB_CONF already defines a share named: $(tr '\n' ' ' <<<"$clash")(Glimly uses [photos] and [config]). Rename that share, then re-run."
  fi
  tmp=$(mktemp)
  render_smb_conf "$TEMPLATES/glimly.smb.conf" "$GLIMLY_DIR" "$(id -un)" "$(id -gn)" "$guest" "$config" >"$tmp"
  install_managed "$tmp" "$GLIMLY_SMB_CONF" 644 root
  rm -f "$tmp"
  ensure_line "$SMB_CONF" "include = $GLIMLY_SMB_CONF" root
  "$SUDO" testparm -s >/dev/null 2>&1 || die "testparm rejects the Samba config; see: sudo testparm -s"
  ensure_share_login "$FIRST_LOGIN"
  if [[ $guest == true ]] && ! testparm -sv 2>/dev/null | grep -qiE '^[[:space:]]*map to guest = bad user'; then
    warn "share.guest is on, but smb.conf's [global] lacks 'map to guest = bad user', so guests will be refused."
  fi
  "$SUDO" systemctl enable --now smbd >/dev/null 2>&1 || true
  samba_reload
  if [[ $config == true ]]; then shares='[photos] and [config]'; fi
  note "shared $shares$(if [[ $guest == true ]]; then printf ' (guests allowed on [photos])'; fi)"
}

# share_user_add NAME: another login for [photos].
share_user_add() {
  ensure_share_login "$1"
  note "'$1' can now open the photos share."
}
