# The tools' store (D-70), sourced by scripts/install-tools.sh and scripts/build-toolbox.sh once they
# have set TOOLS (Mercbot's .tools folder). Each tool is installed once per version into its own
# folder of the store, and .tools gets hard links to it (copies where the store is on another file
# system): a tool already in the store at that version is reused, only a missing or changed one is
# installed, and .tools takes no disk of its own. The store is MERCBOT_TOOLS_STORE when it's set
# (`npm run deploy:prepare` sets the home's $HOME/.cache/mercbot-tools); else, in a Vibe64
# Workspace setup step (a session's or Staging's), the setup cache Vibe64 gives it,
# $VIBE64_SETUP_CACHE_DIR/tools/mercbot-tools, which outlives Staging's fresh source folders; else
# .tools/store. A release never runs from the store: its own links stay when a version is replaced
# or removed, or the store emptied.
#
# The setup cache is shared by Staging's releases and by every session of the project, on branches that may pin other
# versions, so there (STORE_SHARED) the store keeps each tool's other versions and each toolbox stamp's own folder
# rather than removing them, which would make installs take turns reinstalling them; Vibe64 bounds the cache and
# empties it whole. Every other store keeps only the versions in use. One install runs at a time per store (its .lock,
# scripts/install-tools.sh), in the cache across releases and sessions.
STORE_SHARED=""
if [ -n "${MERCBOT_TOOLS_STORE:-}" ]; then
  STORE="$MERCBOT_TOOLS_STORE"
elif [ -n "${VIBE64_SETUP_CACHE_DIR:-}" ]; then
  STORE="$VIBE64_SETUP_CACHE_DIR/tools/mercbot-tools"
  STORE_SHARED=1
else
  STORE="$TOOLS/store"
fi
# Whether programs may run from DIR's file system: a store on one mounted noexec (a home folder often is) can't hold
# the toolbox, whose own programs run. Asked of DIR's nearest folder that exists, as a new store isn't made yet.
tools_exec_allowed() { # dir
  local dir="$1"
  while [ ! -e "$dir" ] && [ "$dir" != "/" ] && [ "$dir" != "." ]; do dir="$(dirname "$dir")"; done
  ! findmnt -no OPTIONS --target "$dir" 2>/dev/null | tr ',' '\n' | grep -qx noexec
}

# The folder STAMP's toolbox is built in (scripts/build-toolbox.sh): the store's one toolbox folder, which a new build
# replaces; in the shared setup cache, a folder per stamp. Its programs run from there, so a store whose file system
# refuses that keeps it in .tools' own store.
tools_toolbox_dir() { # stamp
  if ! tools_exec_allowed "$STORE"; then
    echo "$TOOLS/store/toolbox"
  elif [ -n "$STORE_SHARED" ]; then
    echo "$STORE/toolbox/$(printf '%s' "$1" | sha256sum | cut -c1-16)"
  else
    echo "$STORE/toolbox"
  fi
}

# Makes TO hard links to FROM's files (a copy where the store is on another file system), replacing
# what was there in one rename, so TO is never left half made.
tools_link() { # from to
  rm -rf "$2.new"
  mkdir -p "$(dirname "$2")"
  cp -al "$1" "$2.new" 2>/dev/null || { rm -rf "$2.new"; cp -a "$1" "$2.new"; }
  rm -rf "$2"
  mv "$2.new" "$2"
}

# Installs tool NAME at VERSION into the store with INSTALLER, which fills the folder it's given,
# unless the store has it already; removes the tool's other versions, except in the shared setup cache; and links its PATHS (relative
# to .tools) into .tools, removing any its install didn't make. An install counts only once its
# marker (.done), written last, is there: one cut short is installed again, never used.
tools_install() { # name version installer path...
  # Prefixed, so these locals never hide the variables an installer reads.
  local tool_name="$1" tool_installer="$3" tool_dir="$STORE/$1/$2" tool_other tool_path
  shift 3
  if [ ! -f "$tool_dir/.done" ]; then
    rm -rf "$tool_dir"
    mkdir -p "$tool_dir"
    "$tool_installer" "$tool_dir"
    touch "$tool_dir/.done"
  fi
  if [ -z "$STORE_SHARED" ]; then
    for tool_other in "$STORE/$tool_name"/*; do
      if [ "$tool_other" != "$tool_dir" ]; then rm -f "$tool_other/.done" && rm -rf "$tool_other"; fi
    done
  fi
  for tool_path in "$@"; do
    if [ -e "$tool_dir/$tool_path" ]; then
      tools_link "$tool_dir/$tool_path" "$TOOLS/$tool_path"
    else
      rm -rf "${TOOLS:?}/$tool_path"
    fi
  done
}
