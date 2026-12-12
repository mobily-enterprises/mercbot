#!/usr/bin/env bash
# Installs the desktop apps bots use on their computers, and rclone for people's own storage,
# into .tools/ without root. Versions are pinned and every download is checked against the SHA-256
# sum pinned here, taken from the project's published sums when its version was pinned. Run it on every machine image. Each tool is installed once per
# version into the tools' store and linked into .tools/ (scripts/tools-store.sh, D-70), so a
# tool already in the store at its pinned version is reused and only a missing or changed one is
# installed.
#
#   .tools/bin/rclone                   reaches a person's own storage (WebDAV, Google Drive)
#   .tools/piper/                       Piper text-to-speech and one English voice, for voice memos
#   .tools/apps/<app>/bin/<app>[-cli]   ArtCraft apps: WordCraft, GridCraft, DeckCraft, PdfCraft
#   .tools/coding/node_modules/.bin/    Claude Code and Codex CLI, which people sign in to with their
#                                       own accounts on their bots' computers (the coding hand-off)
#   .tools/desktop/                     the desktops' host programs when the system has none, obtained
#                                       the host's way (host_desktop_tools in the hosting script)
#   .tools/bin/runsc                    gVisor, the sandbox bots' commands run in (D-47)
#   .tools/toolbox/rootfs               the Ubuntu toolbox those commands see (scripts/build-toolbox.sh)
#
# With --test-tools it installs only the programs Mercbot's tests use, and nothing else; that is a Workspace setup step
# of its own (`npm run tools:test-install`, genesis/stack.md), so sessions and test machines have them and a
# deployment (`npm run deploy:prepare`) never downloads them:
#
#   .tools/bin/bao                      OpenBao, run in dev mode by keyKeeperOpenBao.integration.test.js (D-285)
#
# On a host whose programs come from a store (scripts/hosting/store.sh, host_store_toolbox), the toolbox and the
# desktops' programs come from the store at every start (D-86), so this installs only the downloads above, wherever
# it runs (the release's build), and leaves no .tools/desktop or .tools/toolbox (D-92).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TOOLS="$ROOT/.tools"
# The hosting script (HOSTING_SCRIPT, D-68) checks first that this host gives Mercbot what it needs,
# so a host that doesn't stops here, saying why, before anything is downloaded; a store host is checked when
# Mercbot starts there, as the install for it runs where its release is built (D-92). The tests' tools (--test-tools)
# need none of what it checks, so a machine the bots' computers can't run on (a CI runner without Xvfb) still gets them.
[ "${1:-}" = "--test-tools" ] || bash "$ROOT/scripts/namespace.sh" --check-install
# What the install does the host's way comes from it too.
# shellcheck source=hosting/vibe64.sh
. "$ROOT/${HOSTING_SCRIPT:-scripts/hosting/vibe64.sh}"
# shellcheck source=tools-store.sh
. "$ROOT/scripts/tools-store.sh"
DOWNLOADS="$STORE/downloads"
mkdir -p "$TOOLS" "$DOWNLOADS"
# Progress and what went wrong, on standard error; standard output says what was installed.
say() { printf '%s\n' "$*" >&2; }
# One install at a time per store.
exec 9>"$STORE/.lock"
if ! flock -n 9; then
  say "Waiting for another install of Mercbot's tools to finish."
  flock 9
fi
# A checkout's downloads from before the store.
rm -rf "$TOOLS/downloads"

# Raised when an install step below changes, so stores install those tools again.
REVISION=1
# Each with its download's SHA-256 sum: a new version brings its sum from the project's published sums.
GVISOR_RELEASE="release-20261026.0"
GVISOR_SHA="096589d2d6078ba4caa26aa0200932f571aa5da9d08a5156b98ab1d93fa54468"
RCLONE_VERSION="1.75.2"
RCLONE_SHA="efbfe852181f7191eb3c9043ed1ab49c9b2d0ba045c61c926a5da111c939ec5c"
APPS=(
  "wordcraft 0.10.0 ca99ea350ba0aea4103fc8020cad98f051c58d9e9fcf670c119d810108cc45ff"
  "gridcraft 0.11.1 f2c83e6c26449a6c45983e903bf32c1d4c302b2042f263ead995271129c70e87"
  "deckcraft 0.10.0 546616eb2300ce8efb20b44a53e60abfe6b96d71ac606b452a36fd21c6b1ff28"
  "pdfcraft 0.13.0 598519ea2bc77c66ca9a906241e1fe3eccf745f50627ce3cdbd5b5e675a456d3"
)
PDFCRAFT_CLI_SHA="fd40f80157856cadd4348a464ef0acde8f19894d831d78e9823708ecf70a3352"
OPENBAO_VERSION="2.7.3"
OPENBAO_SHA="131df9a21cf3dd2dff47107110b369c9974cbdaa482bcbc723b81b3403c68ecd"
# What the host's way gives depends on the hosting script and the system's release.
HOST_KEY="$( { cat "$ROOT/${HOSTING_SCRIPT:-scripts/hosting/vibe64.sh}" "$ROOT"/scripts/hosting/lib/*.sh; cat /etc/os-release 2>/dev/null || true; } | sha256sum | cut -c1-12)"

fetch() { # url sha256 name
  local url="$1" sum="$2" name="$3"
  if [ ! -f "$DOWNLOADS/$name" ]; then
    say "Downloading $name."
    curl -fsSL --retry 3 -o "$DOWNLOADS/$name.part" "$url"
    mv "$DOWNLOADS/$name.part" "$DOWNLOADS/$name"
  fi
  # One that doesn't match its pinned sum goes, so the next run downloads it again.
  (cd "$DOWNLOADS" && printf '%s  %s\n' "$sum" "$name" | sha256sum -c --quiet -) && return 0
  rm -f "$DOWNLOADS/$name"
  say "$name doesn't match the SHA-256 sum pinned in scripts/install-tools.sh, so it was deleted. Run scripts/install-tools.sh again to download it again; if it still doesn't match, $url isn't the file that was pinned."
  return 1
}

# OpenBao for the tests alone (--test-tools): the release's own build, its sum from the release's checksums.txt.
install_openbao() { # dir
  local name="openbao_${OPENBAO_VERSION}_linux_amd64.tar.gz"
  local base="https://github.com/openbao/openbao/releases/download/v$OPENBAO_VERSION"
  fetch "$base/$name" "$OPENBAO_SHA" "$name"
  mkdir -p "$1/bin"
  tar -xzf "$DOWNLOADS/$name" -C "$1/bin" bao
  echo "OpenBao $OPENBAO_VERSION installed"
}
if [ "${1:-}" = "--test-tools" ]; then
  tools_install openbao "$OPENBAO_VERSION-r$REVISION" install_openbao bin/bao
  rm -rf "$DOWNLOADS"
  echo "Test tools ready in $TOOLS"
  exit 0
fi

# rclone reaches a person's own storage (WebDAV, Nextcloud, Google Drive) for their working copy (D-26, D-91)
install_rclone() { # dir
  local name="rclone-v$RCLONE_VERSION-linux-amd64.deb"
  local base="https://github.com/rclone/rclone/releases/download/v$RCLONE_VERSION"
  fetch "$base/$name" "$RCLONE_SHA" "$name"
  host_unpack_deb "$DOWNLOADS/$name" "$1/package"
  mkdir -p "$1/bin"
  cp "$1/package/usr/bin/rclone" "$1/bin/rclone"
  rm -rf "$1/package"
  echo "rclone $RCLONE_VERSION installed"
}
tools_install rclone "$RCLONE_VERSION-r$REVISION" install_rclone bin/rclone

# Piper speaks bots' voice memos on the server, with one English voice. Both are
# MIT-licensed and pinned by checksum.
PIPER_URL="https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz"
PIPER_SHA="a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992"
VOICE_BASE="https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_GB/alba/medium/en_GB-alba-medium"
VOICE_SHA="401369c4a81d09fdd86c32c5c864440811dbdcc66466cde2d64f7133a66ad03b"
VOICE_JSON_SHA="aa965a2f02ecced632c2694e1fc72bbff6d65f265fab567ca945918c73dd89f4"
install_piper() { # dir
  fetch "$PIPER_URL" "$PIPER_SHA" piper_linux_x86_64.tar.gz
  fetch "$VOICE_BASE.onnx" "$VOICE_SHA" piper-voice.onnx
  fetch "$VOICE_BASE.onnx.json" "$VOICE_JSON_SHA" piper-voice.onnx.json
  tar -xzf "$DOWNLOADS/piper_linux_x86_64.tar.gz" -C "$1"
  cp "$DOWNLOADS/piper-voice.onnx" "$1/piper/voice.onnx"
  cp "$DOWNLOADS/piper-voice.onnx.json" "$1/piper/voice.onnx.json"
  echo "Piper and its voice installed"
}
tools_install piper "$(echo "$PIPER_SHA $VOICE_SHA $VOICE_JSON_SHA" | sha256sum | cut -c1-12)-r$REVISION" install_piper piper

# ArtCraft apps (the tarballs carry both the app and its -cli, which serves MCP)
install_app() { # dir; the loop below sets app, version and sum
  local name="$app-$version-linux-x86_64.tar.gz"
  local base="https://github.com/storytold/$app/releases/download/v$version"
  fetch "$base/$name" "$sum" "$name"
  mkdir -p "$1/apps/$app"
  tar -xzf "$DOWNLOADS/$name" -C "$1/apps/$app" --strip-components=1
  if [ "$app" = "pdfcraft" ] && [ ! -x "$1/apps/$app/bin/pdfcraft-cli" ]; then
    local cli="pdfcraft-cli-$version-linux-x86_64.tar.gz"
    fetch "$base/$cli" "$PDFCRAFT_CLI_SHA" "$cli"
    tar -xzf "$DOWNLOADS/$cli" -C "$1/apps/$app" --strip-components=1
  fi
  echo "$version" > "$1/apps/$app/VERSION"
  echo "$app $version installed"
}
for entry in "${APPS[@]}"; do
  read -r app version sum <<<"$entry"
  tools_install "$app" "$version-r$REVISION" install_app "apps/$app"
done

# Claude Code and Codex CLI for bots' computers (the coding hand-off), each signed in there with
# the person's own account. Pinned in scripts/coding-tools, with npm's integrity check of every
# package in its lock; the computers' gVisor sandboxes see them read-only as /opt/coding.
install_coding() { # dir
  say "Installing Claude Code and Codex CLI with npm."
  mkdir -p "$1/coding"
  cp "$ROOT/scripts/coding-tools/package.json" "$ROOT/scripts/coding-tools/package-lock.json" "$1/coding/"
  (cd "$1/coding" && npm ci --omit=dev --no-audit --no-fund --loglevel=error)
  echo "Coding tools installed"
}
tools_install coding "$(sha256sum < "$ROOT/scripts/coding-tools/package-lock.json" | cut -c1-12)-r$REVISION" install_coding coding

# The bots' desktops' own programs on the host, the host's way (D-68), which depend on what the
# system has; a store host has them in its store (D-92).
install_desktop() { # dir
  say "Installing the desktops' programs."
  host_desktop_tools "$1" "$DOWNLOADS"
}
if host_store_toolbox; then
  rm -rf "$TOOLS/desktop"
else
  tools_install desktop "$(echo "$HOST_KEY $(command -v tint2 hsetroot xterm || true)" | sha256sum | cut -c1-12)-r$REVISION" install_desktop desktop
fi

# gVisor runs bots' commands with its own kernel, rootless and with no network of their own (D-47; the internet only
# through Mercbot's gateway, D-126)
install_gvisor() { # dir
  local name="gvisor-x86_64.tar.bz2"
  local base="https://github.com/google/gvisor/releases/download/$GVISOR_RELEASE"
  rm -f "$DOWNLOADS/$name"
  fetch "$base/$name" "$GVISOR_SHA" "$name"
  mkdir -p "$1/bin"
  tar -xjf "$DOWNLOADS/$name" -C "$1/bin" runsc gvisor-bin
  echo "gVisor $GVISOR_RELEASE installed"
}
tools_install gvisor "$GVISOR_RELEASE-r$REVISION" install_gvisor bin/runsc bin/gvisor-bin
# The toolbox, except on a store host, whose servers make theirs from the store at every start (D-86, D-92).
if host_store_toolbox; then
  rm -rf "$TOOLS/toolbox"
else
  # Without the lock's descriptor: this script holds the lock, and gVisor gets only what it needs.
  bash "$ROOT/scripts/build-toolbox.sh" 9>&-
fi

# The store keeps only what's installed.
rm -rf "$DOWNLOADS"
echo "Tools ready in $TOOLS"
