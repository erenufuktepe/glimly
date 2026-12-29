#!/usr/bin/env bash
# Smoke test for a built image: scripts/smoke.sh <image>
# Runs the image on the host network with a sample home, waits for /api/health, checks the API from inside the
# container (Docker Desktop does not expose host networking to the host), runs `glimly-cli timers`, cleans up.
set -euo pipefail

image=${1:?usage: scripts/smoke.sh <image>}
name="glimly-smoke-$$"
root=$(cd "$(dirname "$0")/.." && pwd)
home=$(mktemp -d)

# Git Bash on Windows: keep /data as is and hand docker a Windows path.
export MSYS_NO_PATHCONV=1
host_path() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else printf '%s' "$1"; fi; }

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  rm -rf "$home"
}
trap cleanup EXIT

fail() {
  echo "smoke: FAIL: $*" >&2
  if docker container inspect "$name" >/dev/null 2>&1; then docker logs "$name" 2>&1 | tail -n 40 >&2; fi
  exit 1
}

docker image inspect "$image" >/dev/null 2>&1 || fail "no image $image"

# Fetches a path inside the container; prints the body, fails unless the status is 200.
api() {
  docker exec "$name" node -e "
    fetch('http://127.0.0.1:8080' + process.argv[1], { signal: AbortSignal.timeout(5000) })
      .then(async (r) => { const body = await r.text(); process.stdout.write(body); process.exit(r.status === 200 ? 0 : 1) })
      .catch(() => process.exit(1))
  " "$1"
}

(cd "$root" && npm run --silent dev:home -- "$(host_path "$home")" >/dev/null)
mkdir -p "$home/cache"

# The container runs as this user, as compose runs it as the device user.
user="$(id -u):$(id -g)"
mounts=()
for dir in config photos cache; do
  mounts+=(--mount "type=bind,source=$(host_path "$home/$dir"),target=/data/$dir")
done

echo "smoke: libraries"
docker run --rm --user "$user" "$image" node -e "
  Promise.all([import('sharp'), import('heic-decode')]).then(([{ default: sharp }]) => {
    if (!sharp.format.webp.output.buffer) throw new Error('sharp cannot write webp')
    console.log('sharp', sharp.versions.sharp, 'libvips', sharp.versions.vips, process.arch)
  }).catch((error) => { console.error(error); process.exit(1) })
" || fail "sharp or heic-decode does not load"

echo "smoke: glimly-cli timers"
timers=$(docker run --rm --user "$user" "${mounts[@]}" "$image" glimly-cli timers) || fail "glimly-cli timers failed"
grep -q '^weekday on ' <<<"$timers" || fail "glimly-cli timers printed: $timers"

echo "smoke: server"
# Another server on the host's 8080 would answer for this one.
if docker run --rm --network host "$image" node -e "
  fetch('http://127.0.0.1:8080/', { signal: AbortSignal.timeout(5000) }).then(() => process.exit(0), () => process.exit(1))
"; then
  fail "something already answers on 127.0.0.1:8080 on the host network; stop it first"
fi
docker run -d --name "$name" --network host --user "$user" "${mounts[@]}" "$image" >/dev/null || fail "docker run"

deadline=$((SECONDS + 60))
while ((SECONDS < deadline)); do
  if api /api/health >/dev/null 2>&1; then break; fi
  [ "$(docker inspect -f '{{.State.Running}}' "$name")" = true ] || fail "container exited"
  sleep 1
done
api /api/health >/dev/null || fail "/api/health not ready after 60 s"

settings=$(api /api/settings) || fail "/api/settings: $settings"
grep -q '"calendars":\[{' <<<"$settings" || fail "/api/settings has no calendars: $settings"
if grep -Eq 'file:|https?:' <<<"$settings"; then fail "/api/settings leaks a link: $settings"; fi
api /api/photos >/dev/null || fail "/api/photos"

[ "$(docker inspect -f '{{.State.Running}}' "$name")" = true ] || fail "container exited"
grep -q 'listening on' <<<"$(docker logs "$name" 2>&1)" || fail "the container's server never said it was listening"

echo "smoke: PASS $image"
