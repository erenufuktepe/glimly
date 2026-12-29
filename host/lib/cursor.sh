#!/usr/bin/env bash
# The invisible pointer. labwc draws its pointer before any page loads, so CSS cannot hide it: every cursor in
# the glimly-blank theme is one transparent pixel, a raw Xcursor file written here (no extra packages).

CURSOR_THEME=glimly-blank
CURSOR_NAMES='default arrow pointer hand1 hand2 text xterm wait watch progress crosshair move grab grabbing
  not-allowed help col-resize row-resize ew-resize ns-resize nesw-resize nwse-resize all-scroll'

# write_blank_cursor FILE: a 1x1 transparent Xcursor image (little-endian header, one table entry, one chunk).
write_blank_cursor() {
  # "Xcur", header 16, version 1.0, 1 entry; entry: image type 0xfffd0002, size 1, at byte 28.
  # Chunk: header 36, type, size 1, version 1, 1x1, hotspot 0,0, delay 0, one ARGB pixel 0.
  local zero='\x00\x00\x00\x00' one='\x01\x00\x00\x00' image='\x02\x00\xfd\xff'
  printf '%b' "Xcur\x10\x00\x00\x00\x00\x00\x01\x00$one" "$image$one\x1c\x00\x00\x00" \
    "\x24\x00\x00\x00$image$one$one$one$one$zero$zero$zero$zero" >"$1"
}

# render_cursor_env FILE REPLACE: labwc's environment file with our theme, on stdout. Another XCURSOR_THEME is
# someone else's setting: return 3 unless REPLACE.
render_cursor_env() {
  local file=$1 replace=$2 line
  if [[ -f $file ]] && [[ $replace != true ]] &&
    grep -E '^XCURSOR_THEME=' "$file" | grep -qvx "XCURSOR_THEME=$CURSOR_THEME"; then
    return 3
  fi
  if [[ -f $file ]]; then
    while IFS= read -r line || [[ -n $line ]]; do
      [[ $line == XCURSOR_THEME=* || $line == XCURSOR_SIZE=* ]] || printf '%s\n' "$line"
    done <"$file"
  fi
  printf 'XCURSOR_THEME=%s\nXCURSOR_SIZE=1\n' "$CURSOR_THEME"
}

# install_cursor REPLACE
install_cursor() {
  local replace=$1 theme="$HOME/.local/share/icons/$CURSOR_THEME" env="$HOME/.config/labwc/environment"
  local name tmp status=0
  mkdir -p "$theme/cursors" "${env%/*}"
  write_blank_cursor "$theme/cursors/left_ptr"
  for name in $CURSOR_NAMES; do ln -sf left_ptr "$theme/cursors/$name"; done
  printf '[Icon Theme]\nName=%s\n' "$CURSOR_THEME" >"$theme/index.theme"
  tmp=$(mktemp)
  render_cursor_env "$env" "$replace" >"$tmp" || status=$?
  if ((status == 3)); then
    rm -f "$tmp"
    note "$env already sets another cursor theme; kept (re-run with --replace-kiosk to use Glimly's)"
    return 0
  fi
  if [[ -f $env ]] && cmp -s "$tmp" "$env"; then
    rm -f "$tmp"
    return 0
  fi
  [[ -f $env ]] && cp -p "$env" "$env.bak"
  mv -f "$tmp" "$env"
  chmod 644 "$env"
}
