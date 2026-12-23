import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// D-70: each tool is installed once per version into the tools' store and hard-linked into .tools,
// so a published Mercbot reinstalls only what changed, and an install cut short is never used.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function withPlace(run) {
  const place = mkdtempSync(path.join(os.tmpdir(), "mb-tools-store-"));
  try {
    return run(place);
  } finally {
    rmSync(place, { recursive: true, force: true });
  }
}

// One install run, as scripts/install-tools.sh makes it: the release's .tools, the shared store and
// a demo tool whose installer counts its runs and writes VERSION into bin/demo (and bin/extra,
// unless NO_EXTRA is set) and a program, bin/run, that says it, failing halfway when HALFWAY is set. Its environment is
// PATH and what the store reads, never the test process's own (whose MERCBOT_TOOLS_STORE or setup cache would be used).
function install(place, { release = "release-1", version = "1", env = {} } = {}) {
  const script = `
    set -euo pipefail
    TOOLS="$PLACE/${release}/.tools"
    . scripts/tools-store.sh
    install_demo() {
      echo run >> "$PLACE/runs"
      mkdir -p "$1/bin"
      echo "half of ${version}" > "$1/bin/demo"
      if [ -n "\${HALFWAY:-}" ]; then exit 1; fi
      echo "demo ${version}" > "$1/bin/demo"
      if [ -z "\${NO_EXTRA:-}" ]; then echo extra > "$1/bin/extra"; fi
      printf '#!/bin/sh\\necho "demo ${version} runs"\\n' > "$1/bin/run"
      chmod +x "$1/bin/run"
    }
    tools_install demo "${version}" install_demo bin/demo bin/extra bin/run`;
  const result = spawnSync("bash", ["-c", script], {
    cwd: ROOT,
    encoding: "utf8",
    env: { PATH: process.env.PATH, PLACE: place, MERCBOT_TOOLS_STORE: path.join(place, "store"), VIBE64_SETUP_CACHE_DIR: "", ...env }
  });
  return { status: result.status, stderr: result.stderr };
}

const runs = (place) => (existsSync(path.join(place, "runs")) ? readFileSync(path.join(place, "runs"), "utf8").split("\n").filter(Boolean).length : 0);
const read = (place, file) => readFileSync(path.join(place, file), "utf8");

test("a tool already in the store is linked into a new release's .tools, not installed or copied again", () => withPlace((place) => {
  assert.equal(install(place).status, 0);
  assert.equal(install(place, { release: "release-2" }).status, 0);
  assert.equal(runs(place), 1, "installed once");
  assert.equal(read(place, "release-2/.tools/bin/demo"), "demo 1\n");
  const linked = statSync(path.join(place, "release-2/.tools/bin/demo"));
  assert.equal(linked.ino, statSync(path.join(place, "store/demo/1/bin/demo")).ino, "a hard link to the store's file");
  assert.equal(linked.nlink, 3, "the store's file and both releases' links");
  assert.ok(!existsSync(path.join(place, "release-2/.tools/.done")), "the marker stays in the store");
}));

test("an install cut short leaves no marker and nothing in .tools, and the next run installs it again", () => withPlace((place) => {
  assert.notEqual(install(place, { env: { HALFWAY: "1" } }).status, 0);
  assert.ok(!existsSync(path.join(place, "store/demo/1/.done")));
  assert.ok(!existsSync(path.join(place, "release-1/.tools/bin/demo")));
  assert.equal(install(place).status, 0);
  assert.equal(runs(place), 2, "installed again, not reused");
  assert.equal(read(place, "release-1/.tools/bin/demo"), "demo 1\n");
}));

test("a new version replaces the old in the store, while a running release keeps its links to the old", () => withPlace((place) => {
  assert.equal(install(place).status, 0);
  assert.equal(install(place, { release: "release-2", version: "2", env: { NO_EXTRA: "1" } }).status, 0);
  assert.ok(!existsSync(path.join(place, "store/demo/1")), "the old version is gone from the store");
  assert.equal(read(place, "release-2/.tools/bin/demo"), "demo 2\n");
  assert.ok(!existsSync(path.join(place, "release-2/.tools/bin/extra")), "what the new install doesn't make isn't linked");
  assert.equal(read(place, "release-1/.tools/bin/demo"), "demo 1\n", "the older release still has its tool");
  // A checkout installs into the same .tools again: it follows the new version.
  assert.equal(install(place, { version: "2", env: { NO_EXTRA: "1" } }).status, 0);
  assert.equal(runs(place), 2);
  assert.equal(read(place, "release-1/.tools/bin/demo"), "demo 2\n");
  assert.ok(!existsSync(path.join(place, "release-1/.tools/bin/extra")));
}));

// A published Mercbot's Prepare (package.json's deploy:prepare), run with an npm stand-in that notes each call and the
// store it was given.
function prepare(place, env) {
  const script = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts["deploy:prepare"];
  mkdirSync(path.join(place, "bin"));
  writeFileSync(path.join(place, "bin/npm"), `#!/bin/bash\necho "npm $* (store: \${MERCBOT_TOOLS_STORE:-none})" >> "${place}/npm"\n`, { mode: 0o755 });
  const result = spawnSync("bash", ["-c", script], { cwd: place, encoding: "utf8", env: { PATH: `${path.join(place, "bin")}:${process.env.PATH}`, ...env } });
  assert.equal(result.status, 0, result.stderr);
  return read(place, "npm").trim().split("\n");
}

test("a published Mercbot's Prepare keeps the store in its home's cache, which outlives releases", () => withPlace((place) => {
  const home = path.join(place, "home");
  assert.deepEqual(prepare(place, { HOME: home }), ["npm ci --include=dev (store: none)", `npm run tools:install (store: ${home}/.cache/mercbot-tools)`]);
}));

test("a published Mercbot's Prepare keeps a store its host names", () => withPlace((place) => {
  const store = path.join(place, "store");
  assert.deepEqual(prepare(place, { HOME: path.join(place, "home"), MERCBOT_TOOLS_STORE: store }), [`npm ci --include=dev (store: ${store})`, `npm run tools:install (store: ${store})`]);
}));

// Running install-tools.sh whole is a real install (its host checks and downloads), so its own lines up to where it
// takes its downloads' folder from the store run here, as the tests' tools' install runs them (--test-tools, no host
// check): the store they end on.
function installToolsStore(env) {
  const lines = readFileSync(path.join(ROOT, "scripts/install-tools.sh"), "utf8").split("\n");
  const head = lines.slice(0, lines.findIndex((line) => line.startsWith("DOWNLOADS=")));
  const result = spawnSync("bash", ["-c", `${head.join("\n")}\nprintf %s "$STORE"`, path.join(ROOT, "scripts/install-tools.sh"), "--test-tools"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, MERCBOT_TOOLS_STORE: "", VIBE64_SETUP_CACHE_DIR: "", ...env }
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("install-tools.sh installs into the store MERCBOT_TOOLS_STORE names", () => withPlace((place) => {
  assert.equal(installToolsStore({ MERCBOT_TOOLS_STORE: path.join(place, "store") }), path.join(place, "store"));
}));

test("install-tools.sh installs into the setup cache's store when only the cache is set", () => withPlace((place) => {
  assert.equal(installToolsStore({ VIBE64_SETUP_CACHE_DIR: path.join(place, "cache") }), path.join(place, "cache/tools/mercbot-tools"));
}));

// Where the store is: MERCBOT_TOOLS_STORE when it's set, else the setup cache Vibe64 gives every Workspace setup step
// (VIBE64_SETUP_CACHE_DIR, sessions and Staging), which outlives a Staging release's fresh source folder, else .tools/store.
function storeOf(place, env) {
  return spawnSync("bash", ["-c", 'TOOLS="$PLACE/release-1/.tools"; . scripts/tools-store.sh; printf %s "$STORE"'], {
    cwd: ROOT,
    encoding: "utf8",
    env: { PATH: process.env.PATH, PLACE: place, MERCBOT_TOOLS_STORE: "", VIBE64_SETUP_CACHE_DIR: "", ...env }
  }).stdout;
}

test("with only Vibe64's setup cache set, the store is the cache's tools/mercbot-tools folder", () => withPlace((place) => {
  assert.equal(storeOf(place, { VIBE64_SETUP_CACHE_DIR: path.join(place, "cache") }), path.join(place, "cache/tools/mercbot-tools"));
}));

test("MERCBOT_TOOLS_STORE wins over Vibe64's setup cache", () => withPlace((place) => {
  assert.equal(storeOf(place, { MERCBOT_TOOLS_STORE: path.join(place, "store"), VIBE64_SETUP_CACHE_DIR: path.join(place, "cache") }), path.join(place, "store"));
}));

test("with neither MERCBOT_TOOLS_STORE nor Vibe64's setup cache set, the store is .tools/store", () => withPlace((place) => {
  assert.equal(storeOf(place, {}), path.join(place, "release-1/.tools/store"));
}));

// An install whose store is the setup cache, as a Staging release's Prepare or a session's setup makes it.
const inCache = (place) => ({ MERCBOT_TOOLS_STORE: "", VIBE64_SETUP_CACHE_DIR: path.join(place, "cache") });
const CACHE_STORE = "cache/tools/mercbot-tools";

test("in the setup cache, a new release's install reuses the store's tool without running its installer again", () => withPlace((place) => {
  assert.equal(install(place, { env: inCache(place) }).status, 0);
  assert.equal(install(place, { release: "release-2", env: inCache(place) }).status, 0);
  assert.equal(runs(place), 1, "installed once");
  assert.equal(statSync(path.join(place, "release-2/.tools/bin/demo")).ino, statSync(path.join(place, CACHE_STORE, "demo/1/bin/demo")).ino);
}));

// The setup cache is shared by Staging's releases and by the project's sessions, whose branches may pin different
// versions: removing the others there would make each install the other's version again, so the cache keeps them (Vibe64
// bounds it and empties it whole).
test("in the setup cache, installing another version keeps the one already there, and going back to it installs nothing", () => withPlace((place) => {
  assert.equal(install(place, { env: inCache(place) }).status, 0);
  assert.equal(install(place, { release: "release-2", version: "2", env: inCache(place) }).status, 0);
  assert.ok(existsSync(path.join(place, CACHE_STORE, "demo/1/.done")), "version 1 is still in the store");
  assert.equal(install(place, { release: "release-3", env: inCache(place) }).status, 0);
  assert.equal(runs(place), 2, "version 1 wasn't installed again");
  assert.equal(read(place, "release-3/.tools/bin/demo"), "demo 1\n");
  assert.equal(read(place, "release-2/.tools/bin/demo"), "demo 2\n");
}));

test("a release's .tools still runs its tool once the setup cache is emptied", () => withPlace((place) => {
  assert.equal(install(place, { env: inCache(place) }).status, 0);
  rmSync(path.join(place, "cache"), { recursive: true });
  assert.equal(spawnSync(path.join(place, "release-1/.tools/bin/run"), { encoding: "utf8" }).stdout, "demo 1 runs\n");
}));

// The toolbox's folder for a stamp (build-toolbox.sh): one per store, replaced by a new build, except in the shared setup
// cache, where each stamp keeps its own, as each tool's version does.
function toolboxDir(place, env, stamp) {
  return spawnSync("bash", ["-c", 'TOOLS="$PLACE/release-1/.tools"; . scripts/tools-store.sh; tools_toolbox_dir "$1"', "bash", stamp], {
    cwd: ROOT,
    encoding: "utf8",
    env: { PATH: process.env.PATH, PLACE: place, MERCBOT_TOOLS_STORE: "", VIBE64_SETUP_CACHE_DIR: "", ...env }
  }).stdout.trim();
}

/** build-toolbox.sh's own lines up to where it chooses its toolbox's folder, run: its stamp and that folder. */
function buildToolboxFolder(env) {
  const lines = readFileSync(path.join(ROOT, "scripts/build-toolbox.sh"), "utf8").split("\n");
  const head = lines.slice(0, lines.findIndex((line) => line.startsWith("BOX=")) + 1);
  const result = spawnSync("bash", ["-c", `${head.join("\n")}\nprintf '%s\\n%s' "$STAMP" "$BOX"`, path.join(ROOT, "scripts/build-toolbox.sh")], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, MERCBOT_TOOLS_STORE: "", VIBE64_SETUP_CACHE_DIR: "", ...env }
  });
  assert.equal(result.status, 0, result.stderr);
  const [stamp, box] = result.stdout.split("\n");
  return { stamp, box };
}

test("build-toolbox.sh builds the toolbox in the store's toolbox folder", () => withPlace((place) => {
  assert.equal(buildToolboxFolder({ MERCBOT_TOOLS_STORE: path.join(place, "store") }).box, path.join(place, "store/toolbox"));
}));

test("build-toolbox.sh builds the toolbox in the folder the setup cache gives its stamp", () => withPlace((place) => {
  const { stamp, box } = buildToolboxFolder(inCache(place));
  const stampHash = spawnSync("bash", ["-c", 'printf %s "$1" | sha256sum | cut -c1-16', "bash", stamp], { encoding: "utf8" }).stdout.trim();
  assert.equal(box, path.join(place, CACHE_STORE, "toolbox", stampHash));
}));

test("outside the setup cache, every stamp's toolbox is the store's one toolbox folder", () => withPlace((place) => {
  const env = { MERCBOT_TOOLS_STORE: path.join(place, "store") };
  assert.equal(toolboxDir(place, env, "base r6 aaaa"), path.join(place, "store/toolbox"));
  assert.equal(toolboxDir(place, env, "base r7 bbbb"), path.join(place, "store/toolbox"));
}));

test("in the setup cache, each stamp's toolbox has a folder of its own", () => withPlace((place) => {
  const env = inCache(place);
  const stampHash = (stamp) => spawnSync("bash", ["-c", 'printf %s "$1" | sha256sum | cut -c1-16', "bash", stamp], { encoding: "utf8" }).stdout.trim();
  assert.equal(toolboxDir(place, env, "base r6 aaaa"), path.join(place, CACHE_STORE, "toolbox", stampHash("base r6 aaaa")));
  assert.equal(toolboxDir(place, env, "base r7 bbbb"), path.join(place, CACHE_STORE, "toolbox", stampHash("base r7 bbbb")));
}));

// The toolbox runs its own programs from the store, which a file system mounted noexec refuses (a home folder often is),
// so build-toolbox.sh keeps it in .tools' own store then. The store may not exist yet on a fresh machine, so the check
// asks the nearest folder that does; findmnt, which fails for a missing path, is stood in for here: every existing
// path is on a noexec file system.
function noexecHome(place) {
  const bin = path.join(place, "bin");
  const home = path.join(place, "home");
  mkdirSync(bin);
  mkdirSync(home);
  // Paths in `home` are on a noexec file system, the rest aren't.
  writeFileSync(path.join(bin, "findmnt"), `#!/bin/bash
target="\${@: -1}"
[ -e "$target" ] || { echo "findmnt: nonexistent path" >&2; exit 1; }
case "$target" in "${home}"*) echo rw,nosuid,nodev,noexec,relatime ;; *) echo rw,relatime ;; esac
`, { mode: 0o755 });
  return { bin, home };
}

test("a store on a noexec file system is seen as one, even before its folder exists", () => withPlace((place) => {
  const { bin, home } = noexecHome(place);
  const allowed = (dir) => spawnSync("bash", ["-c", `TOOLS="${place}/.tools"; . scripts/tools-store.sh; tools_exec_allowed "${dir}" && echo yes || echo no`], {
    cwd: ROOT,
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}` }
  }).stdout.trim();
  assert.equal(allowed(path.join(place, "store")), "yes");
  assert.equal(allowed(home), "no");
  assert.equal(allowed(path.join(home, ".cache", "mercbot-tools")), "no", "a store not made yet, on the home's file system");
}));

test("with the setup cache on a noexec file system, the toolbox is built in .tools' own store", () => withPlace((place) => {
  const { bin, home } = noexecHome(place);
  const env = { PATH: `${bin}:${process.env.PATH}`, VIBE64_SETUP_CACHE_DIR: path.join(home, "cache") };
  assert.equal(toolboxDir(place, env, "base r6 aaaa"), path.join(place, "release-1/.tools/store/toolbox"));
}));

// The toolbox's stamp (scripts/build-toolbox.sh) says which package list a store's toolbox was built from. en_US.UTF-8
// orders that list differently from C, so a stamp sorted in the locale made a toolbox built from a terminal look stale
// to a Prepare without a locale, which built the same toolbox again (25 to 40 minutes). sort is a stand-in that orders
// as a locale's dictionary order does (case folded, punctuation passed over) unless its collation is C, so the test needs
// no locale installed on this machine.
test("the toolbox's stamp is the same in every locale", () => withPlace((place) => {
  const realSort = spawnSync("bash", ["-c", "command -v sort"], { encoding: "utf8" }).stdout.trim();
  mkdirSync(path.join(place, "bin"));
  writeFileSync(path.join(place, "bin/sort"), `#!/bin/bash
case "\${LC_ALL:-\${LC_COLLATE:-\${LANG:-C}}}" in C|POSIX) exec env LC_ALL=C "${realSort}" "$@" ;; *) exec env LC_ALL=C "${realSort}" -f -d "$@" ;; esac
`, { mode: 0o755 });
  const env = (locale) => ({ PATH: `${path.join(place, "bin")}:${process.env.PATH}`, LANG: locale, LC_ALL: locale });
  const sorted = (locale) => spawnSync("bash", ["-c", "printf 'libatk-bridge2.0-0t64\\nlibatk1.0-0t64\\n' | sort"], { encoding: "utf8", env: env(locale) }).stdout;
  assert.notEqual(sorted("en_US.UTF-8"), sorted("C"), "the stand-in orders the toolbox's packages otherwise outside C");
  const lines = readFileSync(path.join(ROOT, "scripts/build-toolbox.sh"), "utf8").split("\n");
  const computed = lines.slice(lines.findIndex((line) => line.startsWith("BASE_RELEASE=")), lines.findIndex((line) => line.startsWith("STAMP=")) + 1);
  const stamp = (locale) => spawnSync("bash", ["-c", `${computed.join("\n")}\nprintf '%s' "$STAMP"`], { encoding: "utf8", env: env(locale) }).stdout;
  assert.match(stamp("C"), /^ubuntu-base-\S+ r\d+ [0-9a-f]{16}$/u);
  assert.equal(stamp("en_US.UTF-8"), stamp("C"));
}));
