#!/usr/bin/env bash
# Shared helpers for setup.sh: messages, the image CLI, templates, and the rules for touching files.
# setup.sh only replaces files that carry the MANAGED header; shared files (smb.conf, labwc autostart) only
# ever gain one line.

MANAGED='managed by glimly setup.sh'
SUDO=${SUDO:-sudo}
DOCKER=${DOCKER:-docker}
# shellcheck disable=SC2034 # used by the other libraries
TEMPLATES=$(cd "$(dirname "${BASH_SOURCE[0]}")/../templates" && pwd)

step() { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
# die MESSAGE [CODE]
die() {
  printf 'setup.sh: %s\n' "$1" >&2
  exit "${2:-1}"
}

# Asks the image's CLI about glimly.yaml. Exit 2 means the config is missing or invalid; stderr says why.
# The answer is data: callers read it with `read`/`case`, never source or eval it.
glimly_cli() {
  "$DOCKER" run --rm --user "$(id -u):$(id -g)" -v "$GLIMLY_DIR/config:/data/config:ro" \
    glimly:current glimly-cli "$1"
}

# in_group USER GROUP: USER is listed in GROUP (as /etc/group says now, not as this login started).
in_group() { [[ " $(id -nG "$1") " == *" $2 "* ]]; }

# True when FILE starts with setup.sh's header.
is_managed() { head -n 3 "$1" 2>/dev/null | grep -qF "$MANAGED"; }

# render_template FILE [NAME=VALUE...]: FILE with every @NAME@ replaced, on stdout.
render_template() {
  local template=$1 line pair name value
  shift
  for pair in "$@"; do
    [[ $pair != *$'\n'* ]] || die "template value for ${pair%%=*} has a line break"
  done
  while IFS= read -r line || [[ -n $line ]]; do
    for pair in "$@"; do
      name=${pair%%=*} value=${pair#*=}
      # Quoted replacement: no `&` expansion (bash 5.2 patsub_replacement).
      line=${line//"@$name@"/"$value"}
    done
    printf '%s\n' "$line"
  done <"$template"
}

# install_managed SRC DEST MODE [root]: puts SRC at DEST unless DEST is a file setup.sh did not write.
# Sets INSTALL_CHANGED to true or false.
install_managed() {
  local src=$1 dest=$2 mode=$3 run=()
  [[ ${4:-} == root ]] && run=("$SUDO")
  INSTALL_CHANGED=false
  if [[ -e $dest ]]; then
    is_managed "$dest" || die "$dest exists and was not written by setup.sh. Move it aside, then re-run."
    cmp -s "$src" "$dest" && return 0
  fi
  "${run[@]}" install -D -m "$mode" "$src" "$dest"
  # shellcheck disable=SC2034 # for callers
  INSTALL_CHANGED=true
}

# ensure_line FILE LINE [root]: appends LINE to FILE unless it already has it, on a line of its own.
ensure_line() {
  local file=$1 line=$2 prefix=''
  if [[ -f $file ]] && grep -qxF -- "$line" "$file"; then return 0; fi
  # A file without a final newline would glue LINE onto its last line.
  [[ -s $file && -n $(tail -c 1 "$file") ]] && prefix=$'\n'
  if [[ ${3:-} == root ]]; then
    printf '%s%s\n' "$prefix" "$line" | "$SUDO" tee -a "$file" >/dev/null
  else
    printf '%s%s\n' "$prefix" "$line" >>"$file"
  fi
}
