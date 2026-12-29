#!/usr/bin/env bash
# Packages for Raspberry Pi OS trixie (Debian 13) and bookworm (Debian 12): wlr-randr, Chromium, Samba, and
# Docker Engine + compose plugin from Docker's apt repository when docker is not there yet.

DOCKER_KEY=/etc/apt/keyrings/docker.asc

# os_codename [OS_RELEASE]: VERSION_CODENAME, read as data (the file is never sourced).
os_codename() {
  local key value
  while IFS='=' read -r key value; do
    if [[ $key == VERSION_CODENAME ]]; then
      value=${value#\"} value=${value%\"}
      printf '%s\n' "$value"
      return 0
    fi
  done <"${1:-/etc/os-release}"
  return 1
}

# chromium_packages CODENAME: package names to try, in order.
chromium_packages() {
  case $1 in
    trixie) printf 'chromium\n' ;;
    bookworm) printf 'chromium chromium-browser\n' ;;
    *) return 1 ;;
  esac
}

# docker_apt_source ARCH CODENAME: the line for Docker's apt repository.
docker_apt_source() {
  printf 'deb [arch=%s signed-by=%s] https://download.docker.com/linux/debian %s stable\n' "$1" "$DOCKER_KEY" "$2"
}

install_packages() {
  local codename=$1 pkg
  "$SUDO" apt-get update -qq
  "$SUDO" apt-get install -y -qq wlr-randr samba curl
  for pkg in $(chromium_packages "$codename"); do
    "$SUDO" apt-get install -y -qq "$pkg" && return 0
  done
  die "could not install Chromium"
}

docker_present() { command -v docker >/dev/null 2>&1; }
compose_present() { docker compose version >/dev/null 2>&1; }
pkg_installed() { [[ $(dpkg-query -W -f='${Status}' "$1" 2>/dev/null) == 'install ok installed' ]]; }

# Which package owns the docker command: docker-ce (Docker's repo), docker.io (Debian), or other.
docker_engine() {
  if pkg_installed docker-ce; then
    printf 'docker-ce\n'
  elif pkg_installed docker.io; then
    printf 'docker.io\n'
  else
    printf 'other\n'
  fi
}

# docker_plan HAS_DOCKER HAS_COMPOSE ENGINE CODENAME: what to do, on stdout. Never replaces an engine that is
# there: Docker's packages conflict with Debian's (docker.io, containerd, runc), and swapping them would stop
# every other container on the box.
#   ok                       nothing to do
#   install-engine           no docker at all: Docker's own packages
#   install docker-compose-plugin | install docker-compose   the compose plugin from the engine's own source
#   stop                     docker without compose that setup cannot complete safely
docker_plan() {
  local has_docker=$1 has_compose=$2 engine=$3 codename=$4
  if [[ $has_docker != true ]]; then
    printf 'install-engine\n'
  elif [[ $has_compose == true ]]; then
    printf 'ok\n'
  elif [[ $engine == docker-ce ]]; then
    printf 'install docker-compose-plugin\n'
  elif [[ $engine == docker.io && $codename == trixie ]]; then
    # Debian 13's docker-compose is v2 and ships the CLI plugin; Debian 12's is the old v1 script.
    printf 'install docker-compose\n'
  else
    printf 'stop\n'
  fi
}

install_docker() {
  local codename=$1 arch tmp list=/etc/apt/sources.list.d/docker.list
  arch=$(dpkg --print-architecture)
  case $arch in
    arm64 | amd64) ;;
    *) die "Glimly's image is built for arm64 and amd64; this system is $arch (use the 64-bit Raspberry Pi OS)" ;;
  esac
  local pkg
  for pkg in containerd runc; do
    if pkg_installed "$pkg"; then
      die "Debian's $pkg package is installed (another container tool uses it). Docker's packages would replace it,
so setup.sh stops here. Install Docker with its compose plugin yourself, then re-run ./setup.sh"
    fi
  done
  "$SUDO" install -m 0755 -d /etc/apt/keyrings
  if [[ ! -s $DOCKER_KEY ]]; then
    tmp=$(mktemp)
    curl -fsSL https://download.docker.com/linux/debian/gpg -o "$tmp"
    "$SUDO" install -m 0644 "$tmp" "$DOCKER_KEY"
    rm -f "$tmp"
  fi
  # A Docker source someone else added is used as it is.
  if [[ ! -e $list && ! -e /etc/apt/sources.list.d/docker.sources ]] || is_managed "$list"; then
    tmp=$(mktemp)
    { printf '# %s\n' "$MANAGED"; docker_apt_source "$arch" "$codename"; } >"$tmp"
    install_managed "$tmp" "$list" 644 root
    rm -f "$tmp"
  fi
  "$SUDO" apt-get update -qq
  "$SUDO" apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
}

# ensure_docker CODENAME: installs Docker or only its compose plugin if needed, and puts the user in the docker
# group. An engine that is already there is never replaced.
ensure_docker() {
  local has_docker=false has_compose=false engine=none plan
  if docker_present; then
    has_docker=true
    engine=$(docker_engine)
    compose_present && has_compose=true
  fi
  plan=$(docker_plan "$has_docker" "$has_compose" "$engine" "$1")
  case $plan in
    ok) note "docker and docker compose already installed" ;;
    install-engine) install_docker "$1" ;;
    'install '*)
      "$SUDO" apt-get install -y -qq "${plan#install }"
      compose_present || die "installed ${plan#install }, but \`docker compose\` still does not work"
      ;;
    *)
      die "docker is installed ($engine) but \`docker compose\` is not, and setup.sh will not replace this Docker
(other containers may depend on it). Install the compose plugin for it, then re-run ./setup.sh"
      ;;
  esac
  in_group "$USER" docker || "$SUDO" usermod -aG docker "$USER"
}
