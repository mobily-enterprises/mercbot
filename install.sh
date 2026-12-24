#!/usr/bin/env bash
# Mercbot's installer: a person's own copy on Ubuntu 24.04 or later or Debian 12 or later, on x86_64, Windows' WSL2
# Ubuntu included (docs/standalone-plan.md, phase 2; D-81, D-289). Run as the person, never as root:
#
#   curl -fsSL https://raw.githubusercontent.com/mobily-enterprises/mercbot/main/install.sh | bash
#   bash install.sh [--version X.Y.Z | --archive FILE] [--port PORT] [--home DIR] [--no-root-step] [--no-start]
#                   [--dry-run] [--help]
#
# It asks nothing. It checks the computer, takes the release (the newest numbered one unless told which), writes the
# settings once (mode 600, secrets generated), runs its one root step with sudo (packages, the database and its user,
# lingering, systemd on WSL2, and on an Ubuntu that restricts user namespaces root's own unshare and runsc for Mercbot
# alone), installs Node, prepares and builds the release, migrates the database, links `mercbot` and starts it.
# Run again, it changes only what is missing or older: the settings' secrets stay, a release already there is kept,
# a newer one goes in through `mercbot upgrade`. --dry-run says each step it would take and changes nothing.
# Sourced (by its tests), it only defines its functions.

INSTALL_REPOSITORY="${MERCBOT_REPOSITORY:-mobily-enterprises/mercbot}"
INSTALL_OS_RELEASE="${MERCBOT_OS_RELEASE:-/etc/os-release}"
INSTALL_USERNS_RESTRICTION="${MERCBOT_USERNS_RESTRICTION:-/proc/sys/kernel/apparmor_restrict_unprivileged_userns}"
INSTALL_MEMINFO="${MERCBOT_MEMINFO:-/proc/meminfo}"
INSTALL_TRUSTED="/usr/local/lib/mercbot"
INSTALL_PACKAGES=(postgresql xvfb x11vnc openbox tar xz-utils bzip2 curl ca-certificates xdg-utils)
# The fingerprint of the key PostgreSQL's own archive signs its packages with (https://www.postgresql.org/download/linux/debian/).
INSTALL_PGDG_KEY=B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8

install_fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

install_say() {
  printf '%s\n' "$1" >&2
}

# A step that changes the computer, or in a dry run the words for it.
install_run() {
  if [ -n "${INSTALL_DRY_RUN:-}" ]; then
    printf 'would run: %s\n' "$*"
  else
    "$@"
  fi
}

install_root() {
  if [ -n "${INSTALL_DRY_RUN:-}" ]; then
    printf 'would run as root: %s\n' "$*"
  else
    sudo "$@"
  fi
}

install_usage() {
  cat <<'HELP'
Usage: install.sh [--version X.Y.Z | --archive FILE] [--port PORT] [--home DIR] [--no-root-step] [--no-start] [--dry-run]

  --version X.Y.Z   Install this numbered release (default: the newest)
  --archive FILE    Install the release in this archive on this computer
  --port PORT       The port Mercbot answers on, on this computer only (default 3001)
  --home DIR        Where Mercbot lives (default ~/.local/share/mercbot)
  --no-root-step    Skip the step run with sudo; say what it would do
  --no-start        Install, but don't start Mercbot
  --dry-run         Say each step, and change nothing

The AI keys come from the environment when it has them: AI_PREMIUM_API_KEY (Together AI), AI_ECONOMY_API_KEY
(DeepInfra) and AI_IMAGES_API_KEY (Google Gemini). Without them Mercbot starts, and its bots say which to add to
~/.local/share/mercbot/mercbot.env. Run the installer again at any time: it keeps what is there.
HELP
}

install_parse() {
  INSTALL_VERSION=""
  INSTALL_ARCHIVE=""
  INSTALL_PORT="3001"
  INSTALL_PORT_GIVEN=""
  INSTALL_HOME="${MERCBOT_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/mercbot}"
  INSTALL_ROOT_STEP=1
  INSTALL_START=1
  INSTALL_DRY_RUN=""
  while [ $# -gt 0 ]; do
    case "$1" in
    --version) [ $# -ge 2 ] || install_fail "--version needs a version, such as --version 0.2.0."; INSTALL_VERSION="${2#v}"; shift ;;
    --archive) [ $# -ge 2 ] || install_fail "--archive needs a release archive's path."; INSTALL_ARCHIVE="$2"; shift ;;
    --port) [ $# -ge 2 ] || install_fail "--port needs a port, such as --port 3001."; INSTALL_PORT="$2"; INSTALL_PORT_GIVEN=1; shift ;;
    --home) [ $# -ge 2 ] || install_fail "--home needs a folder."; INSTALL_HOME="$2"; shift ;;
    --no-root-step) INSTALL_ROOT_STEP="" ;;
    --no-start) INSTALL_START="" ;;
    --dry-run) INSTALL_DRY_RUN=1 ;;
    --help | -h) install_usage; exit 0 ;;
    *) printf 'The installer has no option "%s".\n' "$1" >&2; install_usage >&2; exit 2 ;;
    esac
    shift
  done
  [ -z "$INSTALL_VERSION" ] || install_version_name "$INSTALL_VERSION" ||
    install_fail "\"$INSTALL_VERSION\" isn't a release's version: give one such as 0.2.0."
  [ -z "$INSTALL_VERSION" ] || [ -z "$INSTALL_ARCHIVE" ] || install_fail "Give --version or --archive, not both."
  [[ "$INSTALL_PORT" =~ ^[0-9]+$ ]] && [ "$INSTALL_PORT" -ge 1024 ] && [ "$INSTALL_PORT" -le 65535 ] ||
    install_fail "--port must be a number from 1024 to 65535."
}

# A numbered release's version: X.Y.Z, with a pre-release after a dash (0.2.0, 1.0.0-beta.1).
install_version_name() {
  [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]]
}

# Whether version $1 comes after version $2, as SemVer orders them: X.Y.Z by number, then a release after its own
# pre-releases (1.2.0-rc.1 before 1.2.0, which sort -V alone gets backwards), and pre-releases by their dot-separated
# parts, numbers by value and before words. The same as scripts/mercbot's mercbot_version_after: the installer runs
# on its own, before any release is there to source.
install_version_after() { # version, other version
  local LC_ALL=C main="${1%%-*}" other="${2%%-*}" pre="" other_pre="" i x y
  if [ "$main" != "$other" ]; then
    [ "$(printf '%s\n%s\n' "$main" "$other" | sort -V | tail -n 1)" = "$main" ]
    return
  fi
  case "$1" in *-*) pre="${1#*-}" ;; esac
  case "$2" in *-*) other_pre="${2#*-}" ;; esac
  [ -n "$pre" ] || { [ -n "$other_pre" ]; return; }
  [ -n "$other_pre" ] || return 1
  local -a parts other_parts
  IFS=. read -ra parts <<<"$pre"
  IFS=. read -ra other_parts <<<"$other_pre"
  for ((i = 0; ; i++)); do
    if [ "$i" -ge "${#other_parts[@]}" ]; then [ "$i" -lt "${#parts[@]}" ]; return; fi
    [ "$i" -lt "${#parts[@]}" ] || return 1
    x="${parts[i]}" y="${other_parts[i]}"
    [ "$x" != "$y" ] || continue
    if [[ "$x" =~ ^[0-9]+$ && "$y" =~ ^[0-9]+$ ]]; then [ "$((10#$x))" -gt "$((10#$y))" ]; return; fi
    [[ ! "$x" =~ ^[0-9]+$ ]] || return 1
    [[ ! "$y" =~ ^[0-9]+$ ]] || return 0
    [[ "$x" > "$y" ]]
    return
  done
}

# ID and VERSION_ID from the system's description.
install_os_field() { # name
  { sed -n "s/^$1=//p" "$INSTALL_OS_RELEASE" 2>/dev/null || true; } | tr -d '"' | head -n 1
}

install_on_wsl() {
  grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null || [ -n "${WSL_DISTRO_NAME:-}" ]
}

# The computer: x86_64, Ubuntu 24.04 or later or Debian 12 or later, the person (not root), and enough memory and
# disk, which are only warned about until they're measured on a person's computer.
install_check_computer() {
  local arch id version major memory free
  [ "$(id -u)" != 0 ] || install_fail "Run the installer as yourself, not as root: it asks sudo for its one root step."
  arch="$(uname -m)"
  [ "$arch" = x86_64 ] || install_fail "Mercbot runs on x86_64 computers only for now, because its bots' toolbox is built for them. This one is $arch."
  id="$(install_os_field ID)"
  version="$(install_os_field VERSION_ID)"
  major="${version%%.*}"
  case "$id" in
  ubuntu) [[ "$major" =~ ^[0-9]+$ ]] && [ "$major" -ge 24 ] ||
    install_fail "Mercbot needs Ubuntu 24.04 or later; this computer has Ubuntu ${version:-of an unknown version}." ;;
  debian) [[ "$major" =~ ^[0-9]+$ ]] && [ "$major" -ge 12 ] ||
    install_fail "Mercbot needs Debian 12 or later; this computer has Debian ${version:-of an unknown version}." ;;
  *) install_fail "Mercbot installs on Ubuntu 24.04 or later and Debian 12 or later (Windows: Ubuntu in WSL2); this computer runs ${id:-an unknown system}." ;;
  esac
  INSTALL_OS="$id"
  memory="$(awk '/^MemTotal:/ { print int($2 / 1024 / 1024 + 0.5) }' "$INSTALL_MEMINFO" 2>/dev/null || echo 0)"
  [ "${memory:-0}" -ge 8 ] || install_say "Note: this computer has about ${memory:-0} GB of memory; Mercbot is comfortable with 8 GB or more."
  free="$(df -Pk "$HOME" 2>/dev/null | awk 'NR == 2 { print int($4 / 1024 / 1024) }')"
  [ "${free:-0}" -ge 15 ] || install_say "Note: about ${free:-0} GB of disk is free where Mercbot goes; its tools take about 15 GB."
  return 0
}

# The newest numbered release: GitHub's latest release of the repository, its tag vX.Y.Z.
install_latest_version() {
  local answer tag
  answer="$(curl -fsSL "https://api.github.com/repos/$INSTALL_REPOSITORY/releases/latest" 2>/dev/null)" ||
    install_fail "The installer couldn't ask GitHub for Mercbot's newest release. Check this computer's internet, or name one with --version."
  tag="$(printf '%s' "$answer" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"v\{0,1\}\([^"]*\)".*/\1/p' | head -n 1)"
  install_version_name "$tag" || install_fail "Mercbot's newest release on GitHub has no version the installer knows (\"$tag\"); name one with --version."
  printf '%s' "$tag"
}

# The release's archive on this computer: --archive's, else the tag's source archive from GitHub, downloaded.
install_fetch_release() {
  if [ -n "$INSTALL_ARCHIVE" ]; then
    [ -f "$INSTALL_ARCHIVE" ] || install_fail "There's no release archive at $INSTALL_ARCHIVE."
    INSTALL_RELEASE_ARCHIVE="$INSTALL_ARCHIVE"
    return 0
  fi
  [ -n "$INSTALL_VERSION" ] || INSTALL_VERSION="$(install_latest_version)"
  local url="https://github.com/$INSTALL_REPOSITORY/archive/refs/tags/v$INSTALL_VERSION.tar.gz"
  if [ -n "$INSTALL_DRY_RUN" ]; then
    printf 'would download: %s\n' "$url"
    INSTALL_RELEASE_ARCHIVE=""
    return 0
  fi
  INSTALL_RELEASE_ARCHIVE="$INSTALL_WORK/mercbot-$INSTALL_VERSION.tar.gz"
  install_say "Downloading Mercbot $INSTALL_VERSION."
  curl -fsSL -o "$INSTALL_RELEASE_ARCHIVE" "$url" || install_fail "There's no Mercbot release $INSTALL_VERSION at $url."
}

# The release unpacked in the installer's own folder, and its version, which a named one must match.
install_unpack_release() {
  local found
  INSTALL_RELEASE_DIR="$INSTALL_WORK/release"
  if [ -z "$INSTALL_RELEASE_ARCHIVE" ]; then
    return 0
  fi
  mkdir -p "$INSTALL_RELEASE_DIR"
  tar -xzf "$INSTALL_RELEASE_ARCHIVE" -C "$INSTALL_RELEASE_DIR" --strip-components=1 &&
    [ -f "$INSTALL_RELEASE_DIR/package.json" ] && [ -f "$INSTALL_RELEASE_DIR/scripts/mercbot" ] ||
    install_fail "${INSTALL_ARCHIVE:-The download} isn't a release of Mercbot."
  found="$(sed -n 's/^  "version": "\([^"]*\)",$/\1/p' "$INSTALL_RELEASE_DIR/package.json" | head -n 1)"
  install_version_name "$found" || install_fail "${INSTALL_ARCHIVE:-The download} isn't a numbered release of Mercbot."
  if [ -n "$INSTALL_VERSION" ] && [ "$found" != "$INSTALL_VERSION" ]; then
    install_fail "Mercbot's release $INSTALL_VERSION says it is $found inside, so the installer stopped."
  fi
  INSTALL_VERSION="$found"
}

# The Node major the release needs (package.json's engines: "26.x"), 26 when it says nothing the installer reads.
install_node_major() {
  local major=""
  [ ! -f "$INSTALL_RELEASE_DIR/package.json" ] ||
    major="$(sed -n '/"engines"/,/}/s/.*"node": *"\([0-9]*\).*/\1/p' "$INSTALL_RELEASE_DIR/package.json" | head -n 1)"
  printf '%s' "${major:-26}"
}

# gVisor's pinned release and digest, as the release's tools install takes them (scripts/install-tools.sh).
install_gvisor_pin() { # name
  { sed -n "s/^$1=\"\\([^\"]*\\)\"/\\1/p" "$INSTALL_RELEASE_DIR/scripts/install-tools.sh" 2>/dev/null || true; } | head -n 1
}

# A setting's line in the settings, replaced or added; the file stays the person's alone.
install_set() { # file name value
  local next
  next="$(mktemp "$1.XXXXXX")"
  { grep -v "^$2=" "$1" || true; printf '%s=%s\n' "$2" "$3"; } >"$next"
  mv -f "$next" "$1"
}

install_secret_hex() {
  od -An -vtx1 -N32 /dev/urandom | tr -d ' \n'
}

# The settings, written once (mode 600): this computer's address, production's protections, the secrets generated
# and the database's user. Run again, it keeps every secret and value there, and sets only the port --port gives (and
# the address on it) and the AI keys the environment now gives; without --port, the port is the settings' own.
install_settings() {
  local file="$INSTALL_HOME/mercbot.env" address kind provider name
  if [ -f "$file" ] && [ -z "$INSTALL_PORT_GIVEN" ]; then
    INSTALL_PORT="$(install_setting PORT)"
    INSTALL_PORT="${INSTALL_PORT:-3001}"
  fi
  address="http://localhost:$INSTALL_PORT"
  if [ -n "$INSTALL_DRY_RUN" ]; then
    if [ -f "$file" ]; then
      printf 'would keep the settings in %s\n' "$file"
    else
      printf 'would write the settings to %s (only you can read it), with new secrets, answering at %s\n' "$file" "$address"
    fi
    return 0
  fi
  mkdir -p -m 700 "$INSTALL_HOME"
  if [ ! -f "$file" ]; then
    local fresh
    fresh="$(mktemp "$file.XXXXXX")"
    cat >"$fresh" <<SETTINGS
# Mercbot's settings, written by its installer. Keep them private: they hold the vault key, which opens every
# password and key your bots were given. help/own-copy.md says what each one does.
APP_ENV=production
NODE_ENV=production
HOST=127.0.0.1
PORT=$INSTALL_PORT
APP_PUBLIC_URL=$address
AUTH_LOCAL_SESSION_SECRET=$(install_secret_hex)
AUTH_LOCAL_EMAIL_CONFIRMATION=false
MERCBOT_VAULT_KEY=$(head -c 32 /dev/urandom | base64 | tr -d '\n')
MERCBOT_PUSH_SECRET=$(install_secret_hex)
MERCBOT_MAX_COMPUTERS=1
HOSTING_SCRIPT=scripts/hosting/local.sh
DB_CLIENT=pg
DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=mercbot
DB_USER=mercbot
DB_PASSWORD=$(install_secret_hex)
SETTINGS
    mv -f "$fresh" "$file"
  elif [ -n "$INSTALL_PORT_GIVEN" ]; then
    install_set "$file" PORT "$INSTALL_PORT"
    install_set "$file" APP_PUBLIC_URL "$address"
  fi
  for kind in PREMIUM:together ECONOMY:deepinfra IMAGES:gemini; do
    name="AI_${kind%%:*}_API_KEY"
    provider="AI_${kind%%:*}_PROVIDER"
    if [ -n "${!name:-}" ]; then
      install_set "$file" "$provider" "${kind#*:}"
      install_set "$file" "$name" "${!name}"
    fi
  done
  chmod 600 "$file"
}

# A setting's value from the settings, as written.
install_setting() { # name
  { sed -n "s/^$1=//p" "$INSTALL_HOME/mercbot.env" 2>/dev/null || true; } | tail -n 1
}

# Whether Ubuntu's AppArmor lets only programs it trusts make user namespaces: its setting in /proc, or the file
# MERCBOT_USERNS_RESTRICTION names (as the tests' computers do).
install_userns_restricted() {
  [ "$(cat "$INSTALL_USERNS_RESTRICTION" 2>/dev/null)" = 1 ]
}

# The one root step, run with sudo: the system's packages (PostgreSQL 16 or later from PostgreSQL's own archive where
# the system's is older), the database and its user with the settings' password, lingering so Mercbot runs while
# nobody is signed in, systemd on WSL2, and, where AppArmor restricts user namespaces, root's own copies of unshare
# and of runsc (gVisor at the release's pinned version, checked against its digest) in /usr/local/lib/mercbot under a
# profile that lets just those two make namespaces. The restriction itself stays on for every other program.
install_root_step() {
  local user password
  user="$(id -un)"
  if [ -z "$INSTALL_ROOT_STEP" ]; then
    install_say "Skipping the root step (--no-root-step). Mercbot needs, done once with sudo: the packages ${INSTALL_PACKAGES[*]}, PostgreSQL 16 or later with a database and user \"mercbot\", sudo loginctl enable-linger $user, and on Ubuntu root's own unshare and runsc in $INSTALL_TRUSTED. Run the installer without --no-root-step to do it."
    return 0
  fi
  install_say "The root step: Mercbot's system packages, its database, lingering$(install_userns_restricted && printf ', and its two trusted programs'). sudo may ask for your password."
  if install_on_wsl && [ ! -d /run/systemd/system ]; then
    install_wsl_systemd
  fi
  install_root apt-get update -qq
  install_postgres_version
  install_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${INSTALL_PACKAGES[@]}"
  password="$(install_setting DB_PASSWORD)"
  install_database "$password"
  install_root loginctl enable-linger "$user"
  if install_userns_restricted; then
    install_trusted_programs
  fi
}

# WSL2 runs systemd only when /etc/wsl.conf says so, and only from its next start.
install_wsl_systemd() {
  local conf
  conf="$(mktemp)"
  { cat /etc/wsl.conf 2>/dev/null | grep -v '^systemd=' || true; } | awk '
    /^\[boot\]/ { print; print "systemd=true"; boot = 1; next } { print }
    END { if (!boot) { print "[boot]"; print "systemd=true" } }' >"$conf"
  install_root install -m 644 "$conf" /etc/wsl.conf
  rm -f "$conf"
  [ -n "$INSTALL_DRY_RUN" ] && return 0
  install_fail "Ubuntu in WSL2 now starts with systemd, which Mercbot runs under, from its next start. In Windows PowerShell run: wsl --shutdown
Then open Ubuntu again and run the installer again."
}

# PostgreSQL 16 or later: the system's when it has one, else PostgreSQL's own archive's (Debian 12 ships 15), added
# before any package is installed, so the package postgresql is the archive's and its cluster the only one (the
# system's 15 installed first would keep port 5432, where the database is made).
install_postgres_version() {
  local candidate
  candidate="$(apt-cache policy postgresql 2>/dev/null | sed -n 's/^ *Candidate: \([0-9]*\).*/\1/p')"
  [ -z "$candidate" ] || [ "$candidate" -lt 16 ] || return 0
  [ -n "$INSTALL_DRY_RUN" ] && [ -z "$candidate" ] && return 0
  install_say "This system's PostgreSQL is $candidate; Mercbot needs 16, so it comes from PostgreSQL's own archive."
  install_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates gnupg
  install_postgres_key
  install_root install -d /usr/share/postgresql-common/pgdg
  install_root install -m 644 "$INSTALL_WORK/ACCC4CF8.asc" /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
  install_root sh -c ". /etc/os-release && echo \"deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt \$VERSION_CODENAME-pgdg main\" >/etc/apt/sources.list.d/pgdg.list"
  install_root apt-get update -qq
}

# PostgreSQL's archive's signing key, which apt then trusts for every package from it: downloaded to the installer's
# own folder and kept only when it holds one key, the one PostgreSQL publishes (its fingerprint, INSTALL_PGDG_KEY),
# never on the download alone.
install_postgres_key() {
  local fingerprint
  if [ -n "$INSTALL_DRY_RUN" ]; then
    printf 'would download: https://www.postgresql.org/media/keys/ACCC4CF8.asc, checked against its fingerprint %s\n' "$INSTALL_PGDG_KEY"
    return 0
  fi
  curl -fsSL -o "$INSTALL_WORK/ACCC4CF8.asc" https://www.postgresql.org/media/keys/ACCC4CF8.asc ||
    install_fail "The installer couldn't download PostgreSQL's archive key."
  mkdir -p -m 700 "$INSTALL_WORK/gnupg"
  fingerprint="$(gpg --homedir "$INSTALL_WORK/gnupg" --show-keys --with-colons "$INSTALL_WORK/ACCC4CF8.asc" 2>/dev/null |
    awk -F: '$1 == "pub" { keys++; next } keys == 1 && $1 == "fpr" && !found { found = $10 } END { if (keys == 1) print found }')"
  [ "$fingerprint" = "$INSTALL_PGDG_KEY" ] ||
    install_fail "PostgreSQL's archive key isn't the one PostgreSQL publishes ($INSTALL_PGDG_KEY), so the installer stopped."
}

# The database "mercbot" and its user, which owns it (so `mercbot restore` can replace its schema), with the settings'
# password, given on psql's input, never on a command line. Run again, the password is set again and nothing else.
install_database() { # password
  if [ -n "$INSTALL_DRY_RUN" ]; then
    printf 'would run as root: make the database "mercbot" and its user "mercbot", with the password in the settings\n'
    return 0
  fi
  (cd / && sudo -u postgres psql --quiet --no-psqlrc -v ON_ERROR_STOP=1 -d postgres >/dev/null <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mercbot') THEN CREATE ROLE mercbot LOGIN; END IF;
END \$\$;
ALTER ROLE mercbot WITH LOGIN PASSWORD '$1';
SELECT 'CREATE DATABASE mercbot OWNER mercbot' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'mercbot')
\gexec
SQL
  ) || install_fail "The installer couldn't make Mercbot's database; the reason is above."
}

# The system's own unshare (util-linux's), owned by root: never the one the person's PATH finds first, which any program
# running as the person (Mercbot's own server among them) could have put there, to have root make it a trusted program.
install_system_unshare() {
  local found
  for found in /usr/bin/unshare /bin/unshare; do
    if [ -x "$found" ] && [ "$(stat -c %u "$found" 2>/dev/null)" = 0 ]; then
      printf '%s' "$found"
      return 0
    fi
  done
  install_fail "This system has no unshare of its own (/usr/bin/unshare, from util-linux), so the installer can't make root's copy of it."
}

# Root's copies of unshare and runsc, and the AppArmor profile that lets just those make user namespaces. Only root and
# the person's own group (Mercbot runs as the person) may run them, or reach their folder: any other account on the
# computer keeps the restriction.
install_trusted_programs() {
  local release digest name="gvisor-x86_64.tar.bz2" url profile group unshare
  group="$(id -gn)"
  unshare="$(install_system_unshare)" || exit 1
  release="$(install_gvisor_pin GVISOR_RELEASE)"
  digest="$(install_gvisor_pin GVISOR_SHA)"
  if [ -n "$INSTALL_DRY_RUN" ] && [ -z "$release" ]; then release="(the release's pinned gVisor)"; fi
  [ -n "$release" ] && { [ -n "$digest" ] || [ -n "$INSTALL_DRY_RUN" ]; } ||
    install_fail "The release names no gVisor version in scripts/install-tools.sh, so the installer can't make its trusted runsc."
  url="https://github.com/google/gvisor/releases/download/$release/$name"
  if [ -n "$INSTALL_DRY_RUN" ]; then
    printf 'would download: %s, checked against its digest\n' "$url"
  else
    curl -fsSL -o "$INSTALL_WORK/$name" "$url" || install_fail "The installer couldn't download gVisor $release."
    (cd "$INSTALL_WORK" && printf '%s  %s\n' "$digest" "$name" | sha256sum -c --quiet -) ||
      install_fail "gVisor $release's download isn't the one Mercbot pins, so the installer stopped."
    tar -xjf "$INSTALL_WORK/$name" -C "$INSTALL_WORK" runsc
  fi
  profile="$INSTALL_WORK/apparmor-mercbot"
  [ -n "$INSTALL_DRY_RUN" ] || cat >"$profile" <<PROFILE
# Mercbot (installed by its installer): root's own copies of unshare and runsc, for Mercbot's sandboxes, may make
# user namespaces. Every other program keeps Ubuntu's restriction.
abi <abi/4.0>,
include <tunables/global>

profile mercbot-unshare $INSTALL_TRUSTED/unshare flags=(unconfined) {
  userns,
}

profile mercbot-runsc $INSTALL_TRUSTED/runsc flags=(unconfined) {
  userns,
}
PROFILE
  install_root install -d -o root -g "$group" -m 750 "$INSTALL_TRUSTED"
  install_root install -o root -g "$group" -m 750 "$unshare" "$INSTALL_TRUSTED/unshare"
  install_root install -o root -g "$group" -m 750 "$INSTALL_WORK/runsc" "$INSTALL_TRUSTED/runsc"
  install_root install -o root -g root -m 644 "$profile" /etc/apparmor.d/mercbot
  install_root apparmor_parser -r /etc/apparmor.d/mercbot
}

# Node at the release's major, in Mercbot's own folder, from nodejs.org, checked against its published digests.
install_node() {
  local major have list file
  major="$(install_node_major)"
  have="$("$INSTALL_HOME/node/bin/node" --version 2>/dev/null || true)"
  if [ "${have%%.*}" = "v$major" ]; then
    install_say "Node $have is already there."
    return 0
  fi
  local base="https://nodejs.org/dist/latest-v$major.x"
  if [ -n "$INSTALL_DRY_RUN" ]; then
    printf 'would download: Node %s from %s, checked against SHASUMS256.txt, into %s/node\n' "$major" "$base" "$INSTALL_HOME"
    return 0
  fi
  install_say "Downloading Node $major."
  list="$(curl -fsSL "$base/SHASUMS256.txt")" || install_fail "The installer couldn't reach nodejs.org for Node $major."
  file="$(printf '%s\n' "$list" | awk '$2 ~ /^node-v[0-9.]+-linux-x64\.tar\.xz$/ { print $2; exit }')"
  [ -n "$file" ] || install_fail "nodejs.org lists no Node $major for Linux x64."
  curl -fsSL -o "$INSTALL_WORK/$file" "$base/$file" || install_fail "The installer couldn't download $file."
  (cd "$INSTALL_WORK" && printf '%s\n' "$list" | grep "  $file\$" | sha256sum -c --quiet -) ||
    install_fail "$file isn't the one nodejs.org lists, so the installer stopped."
  rm -rf "$INSTALL_HOME/node.next"
  mkdir -p "$INSTALL_HOME/node.next"
  tar -xJf "$INSTALL_WORK/$file" -C "$INSTALL_HOME/node.next" --strip-components=1
  rm -rf "$INSTALL_HOME/node"
  mv "$INSTALL_HOME/node.next" "$INSTALL_HOME/node"
}

# The version installed (the folder `current` links), or nothing.
install_current_version() {
  local release
  release="$(readlink "$INSTALL_HOME/current" 2>/dev/null)" || return 0
  printf '%s' "${release##*/}"
}

# The release in place: kept when it is the one installed, an upgrade (with its backup) when it's newer, and
# otherwise unpacked, prepared, built, its database migrated and made `current`.
install_release() {
  local current release="$INSTALL_HOME/releases/$INSTALL_VERSION"
  current="$(install_current_version)"
  if [ -n "$INSTALL_DRY_RUN" ] && [ -z "$INSTALL_VERSION" ]; then INSTALL_VERSION="(the newest)"; fi
  if [ -n "$current" ] && [ "$current" = "$INSTALL_VERSION" ]; then
    install_say "Mercbot $current is already installed."
    return 0
  fi
  if [ -n "$current" ]; then
    ! install_version_after "$current" "$INSTALL_VERSION" ||
      install_fail "This computer has Mercbot $current, newer than $INSTALL_VERSION. To go back, restore a backup: mercbot restore FILE"
    install_run "$INSTALL_HOME/current/scripts/mercbot" upgrade "${INSTALL_RELEASE_ARCHIVE:-mercbot-$INSTALL_VERSION.tar.gz}"
    return 0
  fi
  if [ -n "$INSTALL_DRY_RUN" ]; then
    printf 'would install Mercbot %s in %s\n' "$INSTALL_VERSION" "$release"
    printf 'would run: npm run deploy:prepare, npm run build and npm run db:migrate there\n'
    printf 'would link %s/current to it\n' "$INSTALL_HOME"
    return 0
  fi
  mkdir -p "$INSTALL_HOME/releases" "$INSTALL_HOME/data"
  chmod 700 "$INSTALL_HOME/data"
  rm -rf "$release"
  mv "$INSTALL_RELEASE_DIR" "$release"
  install_say "Preparing Mercbot $INSTALL_VERSION: its packages and its bots' tools. The first time takes 15 to 25 minutes."
  (
    # shellcheck source=scripts/mercbot
    export MERCBOT_HOME="$INSTALL_HOME"
    . "$release/scripts/mercbot"
    mercbot_settings
    cd "$release" &&
      MERCBOT_TOOLS_STORE="${MERCBOT_TOOLS_STORE:-$HOME/.cache/mercbot-tools}" npm run --silent deploy:prepare &&
      npm run --silent build &&
      npm run --silent db:migrate
  ) || install_fail "Mercbot $INSTALL_VERSION couldn't be prepared; the reason is above. Run the installer again once it's fixed."
  ln -sfn "releases/$INSTALL_VERSION" "$INSTALL_HOME/current.next"
  mv -T "$INSTALL_HOME/current.next" "$INSTALL_HOME/current"
}

# `mercbot` on the person's PATH: ~/.local/bin, which Ubuntu's profile adds once it exists.
install_command() {
  local bin="$HOME/.local/bin"
  install_run mkdir -p "$bin"
  install_run ln -sfn "$INSTALL_HOME/current/scripts/mercbot" "$bin/mercbot"
  case ":$PATH:" in
  *":$bin:"*) ;;
  *) install_say "Note: $bin isn't on your PATH yet; open a new terminal, or run $bin/mercbot." ;;
  esac
}

install_start() {
  local address="http://localhost:$INSTALL_PORT"
  if [ -z "$INSTALL_START" ]; then
    echo "Mercbot is installed. Start it with: mercbot start, then open it with: mercbot open ($address)"
    return 0
  fi
  if [ -n "$INSTALL_DRY_RUN" ]; then
    echo "would start Mercbot, which answers at $address; open it with: mercbot open"
    return 0
  fi
  (
    # shellcheck source=scripts/mercbot
    export MERCBOT_HOME="$INSTALL_HOME"
    . "$INSTALL_HOME/current/scripts/mercbot"
    set -euo pipefail
    mercbot_settings
    mercbot_start
  ) || exit 1
  echo "Mercbot answers at $address, on this computer only. Open it with: mercbot open"
}

install_main() {
  set -euo pipefail
  umask 077
  install_parse "$@"
  [ -z "$INSTALL_DRY_RUN" ] || echo "A dry run: nothing on this computer changes."
  install_check_computer
  INSTALL_WORK="$(mktemp -d)"
  trap 'rm -rf "$INSTALL_WORK"' EXIT
  install_fetch_release
  install_unpack_release
  install_settings
  install_root_step
  install_node
  install_release
  install_command
  install_start
}

if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then install_main "$@"; fi
