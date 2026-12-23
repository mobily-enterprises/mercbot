import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

// D-68: what depends on the host lives in one hosting script, named by HOSTING_SCRIPT, and a host
// that lacks something stops Mercbot with one plain sentence instead of switching anything off.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const read = (file) => readFileSync(path.join(ROOT, file), "utf8");

// The scripts' environment: PATH to find bash's programs, a HOME of the file's own, and what each check sets; nothing
// else of the test process's, where a session's real settings may be.
const HOME = mkdtempSync(path.join(os.tmpdir(), "mercbot-hosting-home-"));
after(() => rmSync(HOME, { recursive: true, force: true }));
const scriptEnv = (env = {}) => ({ PATH: process.env.PATH, HOME, ...env });

function bash(script, env = {}) {
  const { status, stdout, stderr } = spawnSync("bash", ["-c", script], { cwd: ROOT, env: scriptEnv(env), encoding: "utf8" });
  return { status, stdout, stderr };
}

/** A copy of Mercbot's `files` (paths in its folder) in a folder of the test's own, with `standIns` (path: text) beside them. */
function copyOf(files, standIns) {
  const root = mkdtempSync(path.join(os.tmpdir(), "mercbot-scripts-"));
  for (const [file, text] of [...files.map((file) => [file, readFileSync(path.join(ROOT, file))]), ...Object.entries(standIns)]) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text, { mode: 0o755 });
  }
  return root;
}

test("a HOSTING_SCRIPT that names no file stops the install and the start, naming the variable, the path and the scripts there are", () => {
  for (const script of ["bash scripts/namespace.sh --check", "bash scripts/namespace.sh true", "bash scripts/install-tools.sh", "bash scripts/build-toolbox.sh"]) {
    const { status, stderr } = bash(script, { HOSTING_SCRIPT: "scripts/hosting/nowhere.sh", MERCBOT_NAMESPACE: "" });
    assert.equal(status, 1, script);
    assert.match(stderr, /^HOSTING_SCRIPT is scripts\/hosting\/nowhere\.sh, which doesn't exist in Mercbot's folder\. /u, script);
    assert.match(stderr, /The hosting scripts there are: scripts\/hosting\/local\.sh scripts\/hosting\/store\.sh scripts\/hosting\/vibe64\.sh \(/u, script);
  }
});

// The real install-tools.sh, build-toolbox.sh and namespace.sh, in a copy of scripts/ whose default hosting script
// (vibe64.sh, HOSTING_SCRIPT unset) is a stand-in that writes down each step it takes and which script took it, and whose
// tools' store, the first thing the install does after its checks, writes down the hosting script the install sourced and
// stops it. The build's own host step stops it too.
test("the install and the toolbox build check the host through namespace.sh, then take their host steps from the same script", () => {
  const root = copyOf(["scripts/install-tools.sh", "scripts/build-toolbox.sh", "scripts/namespace.sh"], {
    "scripts/hosting/vibe64.sh": `took() { echo "$1 \${0##*/}" >> "$STEPS"; }
host_check() { took host_check; [ "\${0##*/}" = namespace.sh ] || exit 3; }
host_display_programs() { took host_display_programs; }
host_store_toolbox() { [ -n "\${STORE_HOST:-}" ]; }
HOST_STEPS_FROM=vibe64
`,
    "scripts/tools-store.sh": `echo "tools-store \${HOST_STEPS_FROM:-none} \${0##*/}" >> "$STEPS"
[ "\${0##*/}" = build-toolbox.sh ] || exit 3
tools_toolbox_dir() { echo "$STEPS.box"; }
`,
    "scripts/toolbox-run.sh": ""
  });
  try {
    const run = (script, env = {}) => {
      const STEPS = path.join(root, `steps-${script}-${env.STORE_HOST ? "store" : "ubuntu"}`);
      const { status, stderr } = spawnSync("bash", [`scripts/${script}`], { cwd: root, env: scriptEnv({ STEPS, ...env }), encoding: "utf8" });
      return { status, stderr, steps: existsSync(STEPS) ? readFileSync(STEPS, "utf8").split("\n").filter(Boolean) : [] };
    };
    const install = run("install-tools.sh");
    assert.deepEqual([install.status, install.steps], [3, ["host_check namespace.sh", "host_display_programs namespace.sh", "tools-store vibe64 install-tools.sh"]], install.stderr);
    const build = run("build-toolbox.sh");
    assert.deepEqual([build.status, build.steps], [3, ["tools-store none build-toolbox.sh", "host_check namespace.sh", "host_display_programs namespace.sh", "host_check build-toolbox.sh"]], build.stderr);
    // A store host is checked when Mercbot starts there (D-92): its install skips the check, its toolbox build doesn't.
    const storeInstall = run("install-tools.sh", { STORE_HOST: "1" });
    assert.deepEqual([storeInstall.status, storeInstall.steps], [3, ["tools-store vibe64 install-tools.sh"]], storeInstall.stderr);
    const storeBuild = run("build-toolbox.sh", { STORE_HOST: "1" });
    assert.deepEqual([storeBuild.status, storeBuild.steps], [3, build.steps], storeBuild.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// D-91: bots' files are in an S3 bucket Mercbot reaches itself, and people's storage through rclone's remote control,
// so no host is asked for FUSE: no hosting script opens /dev/fuse, the install brings neither JuiceFS nor a
// fusermount3, the start mounts nothing, and rclone is started as a remote control, never a mount.
test("nothing needs FUSE: no host is asked for /dev/fuse, and nothing is mounted", () => {
  for (const file of ["scripts/hosting/vibe64.sh", "scripts/hosting/local.sh", "scripts/hosting/store.sh", "scripts/hosting/lib/ubuntu.sh"]) {
    assert.doesNotMatch(read(file), /\/dev\/fuse|fusermount|host_fuse_tools/u, file);
  }
  assert.doesNotMatch(read("scripts/serve.sh"), /mount-files|umount|juicefs/u);
  const mounts = read("packages/files/src/server/remoteMounts.js");
  assert.match(mounts, /spawn\(rcloneBinary\(env\), \[\n\s+"rcd",/u);
  assert.doesNotMatch(mounts, /"mount"|fusermount|umount/u);
});

test("a host that lacks something stops with one plain sentence pointing at the README, then the error", () => {
  const { status, stderr } = bash(". scripts/hosting/vibe64.sh; host_refuse 'This host lacks a thing Mercbot needs.' 'thing: not found'");
  assert.equal(status, 1);
  assert.equal(stderr, "This host lacks a thing Mercbot needs. See README → Hosting requirements.\nthing: not found\n");
});

// A person running their own copy is pointed at its help page (help/own-copy.md), not at the developers' README.
test("on a person's own computer a refusal points at the own copy's help page, then the error", () => {
  const { status, stderr } = bash(". scripts/hosting/local.sh; host_refuse 'This computer lacks a thing Mercbot needs.' 'thing: not found'");
  assert.equal(status, 1);
  assert.equal(stderr, "This computer lacks a thing Mercbot needs. See \"What your computer needs\" in help/own-copy.md (/help/own-copy in Mercbot).\nthing: not found\n");
});

test("a host without Xvfb, x11vnc or openbox is refused by name, never started without them", () => {
  const { status, stderr } = bash(". scripts/hosting/vibe64.sh; PATH=/nonexistent; host_display_programs");
  assert.equal(status, 1);
  assert.match(stderr, /^This host has no Xvfb, x11vnc or openbox, which Mercbot's bots' computers need\. See README → Hosting requirements\.\nXvfb: not found; x11vnc: not found; openbox: not found/u);
  // openbox alone missing is refused too: bots' windows would have no frames to move or close.
  const shims = shimFolder({ Xvfb: "exit 0", x11vnc: "exit 0" });
  try {
    for (const hosting of ["vibe64", "local"]) {
      const missing = bash(`. scripts/hosting/${hosting}.sh; PATH=${shims}; host_display_programs`);
      assert.equal(missing.status, 1, hosting);
      assert.match(missing.stderr, new RegExp(`x11vnc: ${shims}/x11vnc; openbox: not found`, "u"), hosting);
    }
  } finally {
    rmSync(shims, { recursive: true, force: true });
  }
});

test("on a host whose programs come from a store, the store, the toolbox's folder and gVisor are checked first, and the toolbox and desktop programs are never made there", () => {
  const unset = bash(". scripts/hosting/store.sh; host_check", { MERCBOT_TOOLBOX_STORE: "", MERCBOT_TOOLBOX_DIR: "" });
  assert.equal(unset.status, 1);
  assert.match(unset.stderr, /^On this host Mercbot's bots' toolbox comes from the store: MERCBOT_TOOLBOX_STORE names the store and MERCBOT_TOOLBOX_DIR the folder the toolbox is made in\. See README → Hosting requirements\.\nMERCBOT_TOOLBOX_STORE= MERCBOT_TOOLBOX_DIR=\n$/u);
  const store = mkdtempSync(path.join(os.tmpdir(), "mercbot-store-"));
  try {
    const noRunsc = bash(`. scripts/hosting/store.sh; PATH=${store}; host_check`, { MERCBOT_TOOLBOX_STORE: store, MERCBOT_TOOLBOX_DIR: path.join(store, "box"), MERCBOT_RUNSC: "" });
    assert.equal(noRunsc.status, 1);
    assert.match(noRunsc.stderr, /^This host has no gVisor \(runsc\), which Mercbot's bots' sandboxes need\. See README → Hosting requirements\.\nrunsc: not found/u);
  } finally {
    rmSync(store, { recursive: true, force: true });
  }
  for (const step of ["host_toolbox_packages", "host_desktop_tools"]) {
    const refused = bash(`. scripts/hosting/store.sh; ${step} a b`);
    assert.equal(refused.status, 1, step);
    assert.match(refused.stderr, /^On this host Mercbot's bots' toolbox and their desktops' programs come from its store, so they're never built or installed here\./u, step);
  }
  // The install's downloads unpack as on Ubuntu (rclone's release is a Debian package), and only a store host says
  // its toolbox comes from the store.
  assert.equal(bash(". scripts/hosting/store.sh; declare -f host_unpack_deb | grep -q 'dpkg-deb -x'").status, 0);
  assert.equal(bash(". scripts/hosting/store.sh; host_store_toolbox").status, 0);
  for (const hosting of ["vibe64", "local"]) assert.equal(bash(`. scripts/hosting/${hosting}.sh; host_store_toolbox`).status, 1, hosting);
});

// D-92: the install for a store host, run where its release is built, brings only the downloads its servers use, never
// the toolbox or the desktops' programs, which the store gives them at every start; an Ubuntu host's install is
// unchanged. It runs the real install-tools.sh, namespace.sh and hosting scripts in a copy of scripts/ whose tools'
// store and toolbox build are stand-ins that record what they are asked to install.
test("on a host whose programs come from a store, the install brings only the downloads: no toolbox and no desktop programs", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mercbot-store-install-"));
  const shims = shimFolder({ unshare: "exit 0", Xvfb: "exit 0", x11vnc: "exit 0", openbox: "exit 0" });
  try {
    mkdirSync(path.join(root, "scripts/hosting/lib"), { recursive: true });
    mkdirSync(path.join(root, "scripts/coding-tools"), { recursive: true });
    for (const file of ["scripts/install-tools.sh", "scripts/namespace.sh", "scripts/hosting/store.sh", "scripts/hosting/vibe64.sh",
      "scripts/hosting/local.sh", "scripts/hosting/lib/ubuntu.sh", "scripts/coding-tools/package.json", "scripts/coding-tools/package-lock.json"]) {
      writeFileSync(path.join(root, file), readFileSync(path.join(ROOT, file)));
    }
    writeFileSync(path.join(root, "scripts/tools-store.sh"), 'STORE="$MERCBOT_TOOLS_STORE"\ntools_install() { echo "$1" >> "$INSTALLED"; }\n');
    writeFileSync(path.join(root, "scripts/build-toolbox.sh"), 'echo toolbox >> "$INSTALLED"\n');
    const install = (hosting) => {
      const installed = path.join(root, `installed-${hosting}`);
      // What an earlier install left in the checkout: a toolbox and desktop programs.
      mkdirSync(path.join(root, ".tools/toolbox/rootfs/etc"), { recursive: true });
      mkdirSync(path.join(root, ".tools/desktop/usr/bin"), { recursive: true });
      const result = spawnSync("bash", ["scripts/install-tools.sh"], {
        cwd: root,
        encoding: "utf8",
        env: {
          PATH: `${shims}:${process.env.PATH}`, HOME, HOSTING_SCRIPT: `scripts/hosting/${hosting}.sh`, INSTALLED: installed,
          MERCBOT_TOOLS_STORE: path.join(root, "store"), MERCBOT_TOOLBOX_STORE: "", MERCBOT_TOOLBOX_DIR: "", MERCBOT_NAMESPACE: ""
        }
      });
      return {
        status: result.status,
        stderr: result.stderr,
        installed: existsSync(installed) ? readFileSync(installed, "utf8").split("\n").filter(Boolean) : [],
        left: ["toolbox", "desktop"].filter((folder) => existsSync(path.join(root, ".tools", folder)))
      };
    };
    const downloads = ["rclone", "piper", "wordcraft", "gridcraft", "deckcraft", "pdfcraft", "coding", "gvisor"];
    // A store host's build: it has none of the store's settings, which only its servers get.
    const store = install("store");
    assert.equal(store.status, 0, store.stderr);
    assert.deepEqual(store.installed, downloads);
    assert.deepEqual(store.left, [], "no .tools/toolbox or .tools/desktop on a store host");
    const vibe64 = install("vibe64");
    assert.equal(vibe64.status, 0, vibe64.stderr);
    assert.deepEqual(vibe64.installed, [...downloads.slice(0, 7), "desktop", "gvisor", "toolbox"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(shims, { recursive: true, force: true });
  }
});

// A folder of stand-in programs, each a bash script with the body given, for PATH.
function shimFolder(programs) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mercbot-hosting-"));
  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(path.join(dir, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  }
  return dir;
}

// A person's own computer (docs/standalone-plan.md, change 2): every refusal says which command fixes it. Each test has
// its own trusted folder (MERCBOT_TRUSTED_DIR) and tools folder, and runs local.sh with stand-in programs first on PATH.
function localComputer(context) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mercbot-local-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const trusted = path.join(dir, "trusted");
  const tools = path.join(dir, "tools");
  mkdirSync(trusted);
  mkdirSync(path.join(tools, "bin"), { recursive: true });
  const run = (script, programs) => {
    const shims = shimFolder(programs);
    try {
      return bash(`. scripts/hosting/local.sh; PATH=${shims}:$PATH; ${script}`, { MERCBOT_TRUSTED_DIR: trusted, MERCBOT_TOOLS_DIR: tools });
    } finally {
      rmSync(shims, { recursive: true, force: true });
    }
  };
  return { trusted, tools, run };
}
const ROOT_STEP = "Run Mercbot's installer again and agree to its root step. See \"What your computer needs\" in help/own-copy.md (/help/own-copy in Mercbot).";
// stat as it answers for a copy the root step made: root's, writable by root alone.
const ROOTS_OWN = 'case "$2" in %u) echo 0 ;; %a) echo 755 ;; esac';

test("on a person's computer, one that isn't x86_64 is refused", (context) => {
  const refused = localComputer(context).run("host_check", { uname: "echo aarch64" });
  assert.deepEqual([refused.status, refused.stderr], [1,
    "Mercbot runs on x86_64 computers only for now, because its bots' toolbox is built for them. See \"What your computer needs\" in help/own-copy.md (/help/own-copy in Mercbot).\nuname -m: aarch64\n"]);
});

test("on a person's computer, AppArmor refusing the system's unshare asks for the root step, with unshare's error", (context) => {
  const refused = localComputer(context).run("host_check", { unshare: 'echo "unshare: write failed /proc/self/uid_map: Operation not permitted" >&2; exit 1' });
  assert.deepEqual([refused.status, refused.stderr], [1,
    `This computer doesn't let Mercbot make its own sandboxes, which its bots' computers need. ${ROOT_STEP}\nunshare: write failed /proc/self/uid_map: Operation not permitted\n`]);
});

test("on a person's computer, a trusted copy of unshare that isn't root's own is never used", (context) => {
  const { trusted, run } = localComputer(context);
  writeFileSync(path.join(trusted, "unshare"), "#!/bin/bash\nexit 0\n", { mode: 0o755 });
  const refused = run("host_check", { unshare: "exit 0", stat: 'case "$2" in %u) echo 1000 ;; %a) echo 755 ;; esac' });
  assert.deepEqual([refused.status, refused.stderr], [1,
    `This computer's copy of unshare for Mercbot isn't root's own, so Mercbot won't trust it. ${ROOT_STEP}\n${trusted}/unshare: owner 1000, mode 755 (it must be root's, writable by root alone)\n`]);
});

test("on a person's computer, a trusted copy of runsc older than the tools' gVisor asks for the root step again", (context) => {
  const { trusted, tools, run } = localComputer(context);
  writeFileSync(path.join(trusted, "runsc"), "old gVisor", { mode: 0o755 });
  writeFileSync(path.join(tools, "bin", "runsc"), "new gVisor", { mode: 0o755 });
  const refused = run("host_check", { unshare: "exit 0", stat: ROOTS_OWN });
  assert.deepEqual([refused.status, refused.stderr], [1,
    `Mercbot's gVisor was updated, and this computer's trusted copy is still the old one. ${ROOT_STEP}\n${trusted}/runsc differs from ${tools}/bin/runsc\n`]);
});

test("on a person's computer, a trusted copy of runsc that is the tools' own but writable by others is never used", (context) => {
  const { trusted, tools, run } = localComputer(context);
  writeFileSync(path.join(trusted, "runsc"), "gVisor", { mode: 0o755 });
  writeFileSync(path.join(tools, "bin", "runsc"), "gVisor", { mode: 0o755 });
  const refused = run("host_check", { unshare: "exit 0", stat: 'case "$2" in %u) echo 0 ;; %a) echo 775 ;; esac' });
  assert.deepEqual([refused.status, refused.stderr], [1,
    `This computer's copy of runsc for Mercbot isn't root's own, so Mercbot won't trust it. ${ROOT_STEP}\n${trusted}/runsc: owner 0, mode 775 (it must be root's, writable by root alone)\n`]);
});

test("on a person's computer, a trusted copy of unshare with none of runsc asks for the root step again", (context) => {
  const { trusted, run } = localComputer(context);
  writeFileSync(path.join(trusted, "unshare"), "#!/bin/bash\nexit 0\n", { mode: 0o755 });
  const refused = run("host_check", { stat: ROOTS_OWN });
  assert.deepEqual([refused.status, refused.stderr], [1,
    `This computer has a trusted copy of unshare for Mercbot but none of runsc, which its bots' sandboxes need. ${ROOT_STEP}\n${trusted}/runsc: not found\n`]);
});

test("on a person's computer, a missing display program is refused with the apt-get command that installs them", (context) => {
  // Only the shims are searched (the first folder on PATH), so a computer that has x11vnc and openbox can't answer.
  const { run } = localComputer(context);
  const refused = run('PATH="${PATH%%:*}"; host_display_programs', { Xvfb: "exit 0" });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^This computer lacks Xvfb, x11vnc or openbox, which Mercbot's bots' computers need\. Install them with: sudo apt-get install xvfb x11vnc openbox See "What your computer needs" in help\/own-copy\.md \(\/help\/own-copy in Mercbot\)\.\nXvfb: \/.+\/Xvfb; x11vnc: not found; openbox: not found \(PATH=\/.+\)\n$/u);
});

test("where the computer allows namespaces, Mercbot uses its own unshare and the tools' gVisor", () => {
  const trusted = mkdtempSync(path.join(os.tmpdir(), "mercbot-trusted-"));
  const shims = shimFolder({ unshare: "exit 0" });
  try {
    const { status, stdout } = bash(`. scripts/hosting/local.sh; PATH=${shims}:$PATH; host_check; echo "$MERCBOT_UNSHARE|\${MERCBOT_RUNSC-none}"`, { MERCBOT_TRUSTED_DIR: trusted, MERCBOT_RUNSC: "" });
    assert.equal(status, 0);
    assert.equal(stdout, `${shims}/unshare|\n`);
  } finally {
    rmSync(trusted, { recursive: true, force: true });
    rmSync(shims, { recursive: true, force: true });
  }
});

// The real namespace.sh in a copy of scripts/ whose hosting script names a stand-in unshare that writes down how it ran.
test("a command run in Mercbot's namespace goes through the hosting script's unshare, as the namespace's root with its own mounts", () => {
  const root = copyOf(["scripts/namespace.sh"], {
    "scripts/hosting/vibe64.sh": 'host_check() { export MERCBOT_UNSHARE="$STAND_IN_UNSHARE"; }\nhost_display_programs() { :; }\nhost_store_toolbox() { return 1; }\n',
    "unshare": '#!/bin/bash\nprintf \'%s\\n\' "$MERCBOT_NAMESPACE" "$@" > "$RAN"\n'
  });
  try {
    const RAN = path.join(root, "ran");
    const { status, stderr } = spawnSync("bash", ["scripts/namespace.sh", "echo", "hi"], { cwd: root, env: scriptEnv({ STAND_IN_UNSHARE: path.join(root, "unshare"), RAN }), encoding: "utf8" });
    assert.equal(status, 0, stderr);
    assert.deepEqual(readFileSync(RAN, "utf8").split("\n").filter(Boolean), ["own", "--user", "--map-root-user", "--mount", "--", "echo", "hi"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("bots' computers and the speed script start their display the same way, without shared memory", async () => {
  const { xvfbArgs } = await import("../../packages/computer/src/server/computerManager.js");
  assert.deepEqual(xvfbArgs(93), [":93", "-screen", "0", "1280x800x24", "-nolisten", "tcp", "-extension", "MIT-SHM"]);
  assert.ok(read("scripts/measure-browser-speed.mjs").includes('spawn(process.env.MERCBOT_XVFB || "Xvfb", xvfbArgs(display), { stdio: "ignore" })'));
});

// The real install-tools.sh, namespace.sh and tools-store.sh in a copy of scripts/ with a store of the run's own, whose
// default hosting script is a stand-in that checks nothing and unpacks a Debian package as a folder, and whose toolbox
// build is a stand-in. Programs it may call are stand-ins first on PATH that write each call into EVENTS: curl serves
// each download (named as the install saves it) as an archive holding what its install unpacks, with SALT in every file; npm, apt-get, dpkg, juicefs
// and fusermount only say they ran. With `accept`, sha256sum's checks (-c) are written down and answered as matches,
// and its other work is the real sha256sum's; else it is the real one, and no stand-in download matches its sum.
function installRun(context, { args = [], accept = false, salt = "one" } = {}) {
  const root = copyOf(["scripts/install-tools.sh", "scripts/namespace.sh", "scripts/tools-store.sh", "scripts/coding-tools/package.json",
    "scripts/coding-tools/package-lock.json"], {
    "scripts/hosting/vibe64.sh": `host_check() { :; }
host_display_programs() { :; }
host_store_toolbox() { return 1; }
host_unpack_deb() { mkdir -p "$2/usr/bin" && cp "$1" "$2/usr/bin/rclone"; }
host_desktop_tools() { echo "desktop" >> "$EVENTS"; mkdir -p "$1/bin"; }
`,
    "scripts/hosting/lib/none.sh": "",
    "scripts/build-toolbox.sh": 'echo "toolbox" >> "$EVENTS"\n'
  });
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const real = spawnSync("bash", ["-c", "command -v sha256sum"], { env: scriptEnv(), encoding: "utf8" }).stdout.trim();
  // An archive of `files` (each holding SALT and its own path), its top-level entries named as a release's are.
  const archive = (files, how = "z") => {
    const tops = [...new Set(files.split(" ").map((file) => file.split("/")[0]))].join(" ");
    return `d="$(mktemp -d)"; for f in ${files}; do mkdir -p "$(dirname "$d/$f")"; echo "$SALT $f" > "$d/$f"; done; tar -c${how}f "$out" -C "$d" ${tops}; rm -rf "$d"`;
  };
  const shims = shimFolder({
    curl: `out=""; while [ "$#" -gt 1 ]; do [ "$1" = -o ] && out="$2"; shift; done
name="\${out##*/}"; name="\${name%.part}"; echo "download $name" >> "$EVENTS"
case "$name" in
  openbao_*) ${archive("bao")} ;;
  piper_linux_*) ${archive("piper/piper")} ;;
  pdfcraft-cli-*) ${archive("top/bin/pdfcraft-cli")} ;;
  pdfcraft-*) ${archive("top/bin/pdfcraft")} ;;
  *craft-*) app="\${name%%-*}"; ${archive("top/bin/$app top/bin/$app-cli")} ;;
  gvisor-*) ${archive("runsc gvisor-bin", "j")} ;;
  *) echo "$SALT $name" > "$out" ;;
esac`,
    sha256sum: accept
      ? `if [ "\${1:-}" = -c ]; then while read -r line; do echo "check $line" >> "$EVENTS"; done; exit 0; fi\nexec '${real}' "$@"`
      : `exec '${real}' "$@"`,
    npm: 'echo "npm $*" >> "$EVENTS"',
    ...Object.fromEntries(["apt-get", "dpkg", "dpkg-deb", "juicefs", "fusermount", "fusermount3"].map((name) => [name, `echo "ran ${name}" >> "$EVENTS"`]))
  });
  context.after(() => rmSync(shims, { recursive: true, force: true }));
  const EVENTS = path.join(root, "events");
  const store = path.join(root, "store");
  const { status, stdout, stderr } = spawnSync("bash", ["scripts/install-tools.sh", ...args], {
    cwd: root, encoding: "utf8", env: { PATH: `${shims}:${process.env.PATH}`, HOME, EVENTS, SALT: salt, MERCBOT_TOOLS_STORE: store, MERCBOT_NAMESPACE: "" }
  });
  const events = existsSync(EVENTS) ? readFileSync(EVENTS, "utf8").split("\n").filter(Boolean) : [];
  return { status, stdout, stderr, events, root, downloads: path.join(store, "downloads") };
}

/** The downloads and their checks in a run's events, each download with the check that follows it, if it's one. */
const checkedDownloads = (events) => events.flatMap((event, at) => {
  const [kind, name] = event.split(" ");
  if (kind !== "download") return [];
  const [next, sum, checked] = (events[at + 1] || "").split(/ +/u);
  return [{ name, checked: next === "check" && checked === name ? sum : null }];
});

// A download is checked against a sum the repository pins, never one fetched beside it: a release whose files and
// sums were both replaced would pass a check against its own sums (gVisor is the sandbox's boundary itself).
test("a download that doesn't match the sum pinned for it is deleted, and the install stops there, naming it", (context) => {
  const { status, stderr, events, downloads } = installRun(context);
  const [download, ...after] = events;
  assert.deepEqual([status, after], [1, []], stderr);
  const name = download.replace(/^download /u, "");
  const url = new RegExp(`(https://\\S+/${name.replaceAll(".", "\\.")}) isn't the file that was pinned\\.`, "u").exec(stderr)?.[1];
  // Between them, sha256sum's own warning.
  const lines = stderr.split("\n").filter(Boolean);
  assert.deepEqual([lines[0], lines.at(-1)], [`Downloading ${name}.`,
    `${name} doesn't match the SHA-256 sum pinned in scripts/install-tools.sh, so it was deleted. Run scripts/install-tools.sh again to download it again; if it still doesn't match, ${url} isn't the file that was pinned.`]);
  assert.equal(existsSync(path.join(downloads, name)), false, "the download is gone");
});

test("the tests' tools' one download, OpenBao, is refused the same way when it doesn't match its sum", (context) => {
  const { status, stderr, events } = installRun(context, { args: ["--test-tools"] });
  assert.equal(status, 1);
  assert.deepEqual(events.map((event) => event.split(" ")[0]), ["download"]);
  const lines = stderr.split("\n").filter(Boolean);
  assert.match(lines[0], /^Downloading openbao_[\d.]+_linux_amd64\.tar\.gz\.$/u);
  assert.match(lines.at(-1), /^openbao_[\d.]+_linux_amd64\.tar\.gz doesn't match the SHA-256 sum pinned in scripts\/install-tools\.sh, so it was deleted\./u);
});

test("every download the install makes is checked, before it's used, against a sum that doesn't depend on what was downloaded", (context) => {
  const one = installRun(context, { accept: true, salt: "one" });
  assert.equal(one.status, 0, one.stderr);
  const checked = checkedDownloads(one.events);
  assert.equal(checked.length, 10, "rclone, Piper and its voice's two files, the four ArtCraft apps, PdfCraft's command line and gVisor");
  assert.equal(new Set(checked.map((download) => download.name)).size, 10, "each its own file");
  for (const { name, checked: sum } of checked) assert.match(String(sum), /^[0-9a-f]{64}$/u, name);
  // Downloads holding other bytes are checked against the same sums: they are the script's, not read from a download.
  const two = installRun(context, { accept: true, salt: "two" });
  assert.deepEqual(checkedDownloads(two.events), checked);
  // What was checked is what's installed.
  for (const tool of ["bin/rclone", "bin/runsc", "bin/gvisor-bin", "piper/piper", "piper/voice.onnx", "apps/pdfcraft/bin/pdfcraft-cli", "apps/wordcraft/bin/wordcraft-cli"]) {
    assert.equal(readFileSync(path.join(one.root, ".tools", tool), "utf8").startsWith("one "), true, tool);
  }
  const openbao = installRun(context, { args: ["--test-tools"], accept: true });
  assert.equal(openbao.status, 0, openbao.stderr);
  assert.deepEqual(checkedDownloads(openbao.events).map(({ checked: sum }) => /^[0-9a-f]{64}$/u.test(String(sum))), [true]);
});

// D-68: what the install does the host's way is the hosting script's (here a stand-in), and D-91: nothing of FUSE.
test("the install runs nothing the host's way itself, and nothing of FUSE: no apt-get, dpkg, JuiceFS or fusermount", (context) => {
  const { status, stderr, events } = installRun(context, { accept: true });
  assert.equal(status, 0, stderr);
  assert.deepEqual(events.filter((event) => event.startsWith("ran ")), []);
  assert.deepEqual(events.filter((event) => !/^(download|check) /u.test(event)), ["npm ci --omit=dev --no-audit --no-fund --loglevel=error", "desktop", "toolbox"]);
});

test("the toolbox's Ubuntu base is checked against a sum pinned in the build script", () => {
  const build = read("scripts/build-toolbox.sh");
  assert.doesNotMatch(build, /SHA256SUMS/u);
  assert.match(build, /^BASE_SHA="[0-9a-f]{64}"$/mu);
  assert.match(build, /^download "\$BOX\/downloads\/\$BASE" "\$BASE_SHA" "\$BASE_RELEASE\/\$BASE"$/mu);
  assert.match(build, /echo "\$2 {2}\$1" \| sha256sum -c --quiet -/u);
});

// A private APT folder reads its own settings only (ubuntu.sh private_apt_config): a host's own hooks, such as a container
// image's docker-clean, whose rm of the system's cache fails as a non-root account, never run with the toolbox's apt.
test("the toolbox's private apt reads its own settings folder, never the host's hooks", (context) => {
  if (spawnSync("apt-config", ["dump"]).status !== 0) return context.skip("apt-config isn't on this machine: ubuntu.sh runs only where apt is");
  const apt = mkdtempSync(path.join(os.tmpdir(), "private-apt-"));
  context.after(() => rmSync(apt, { recursive: true, force: true }));
  const dumped = bash(`host_refuse() { exit 1; }; . scripts/hosting/lib/ubuntu.sh; private_apt_config "${apt}"; APT_CONFIG="${apt}/apt.conf" apt-config dump`);
  assert.equal(dumped.status, 0, dumped.stderr);
  // What apt holds reading an empty settings folder of the test's own: its built-in settings alone. The private apt's
  // settings are exactly those, its own folder named in place of the empty one, so nothing of the host's (its hooks,
  // its proxies) comes in.
  const bare = path.join(apt, "bare");
  mkdirSync(path.join(bare, "parts"), { recursive: true });
  writeFileSync(path.join(bare, "apt.conf"), `Dir::Etc::Parts "${bare}/parts";\n`);
  const builtIn = bash(`APT_CONFIG="${bare}/apt.conf" apt-config dump`);
  assert.equal(builtIn.status, 0, builtIn.stderr);
  const lines = (dump, folder) => dump.split("\n").filter(Boolean).map((line) => line.replaceAll(folder, "<its own folder>"));
  assert.deepEqual(lines(dumped.stdout, `${apt}/etc/apt/apt.conf.d`), lines(builtIn.stdout, `${bare}/parts`));
  for (const call of ["update -qq", "install -y -qq --download-only", "download \"$@\""]) {
    assert.ok(read("scripts/hosting/lib/ubuntu.sh").split("\n").some((line) => line.includes("APT_CONFIG=\"$apt/apt.conf\" apt-get") && line.includes(call)), call);
  }
});

// A machine's desktop packages (ubuntu.sh host_apt_download): with the host's own apt lists where they hold them, else
// with lists of the host's sources fetched into a private APT folder under the downloads, as a non-root account can.
function aptDownload(context, aptGet) {
  const downloads = mkdtempSync(path.join(os.tmpdir(), "mercbot-apt-download-"));
  const shims = shimFolder({ "apt-get": `echo "\${APT_CONFIG:-}|$*" >> "$LOG"\n${aptGet}` });
  context.after(() => {
    rmSync(downloads, { recursive: true, force: true });
    rmSync(shims, { recursive: true, force: true });
  });
  const LOG = path.join(downloads, "calls");
  const ran = bash(`host_refuse() { exit 1; }; . scripts/hosting/lib/ubuntu.sh; PATH=${shims}:$PATH; host_apt_download "${downloads}" tint2 hsetroot`, { LOG });
  return { ...ran, downloads, calls: readFileSync(LOG, "utf8").split("\n").filter(Boolean) };
}

test("packages the host's own apt lists hold are downloaded with them, and nothing else runs", (context) => {
  const { status, stderr, downloads, calls } = aptDownload(context, "exit 0");
  assert.equal(status, 0, stderr);
  assert.deepEqual(calls, ["|download tint2 hsetroot"]);
  assert.equal(existsSync(path.join(downloads, "apt")), false);
});

test("packages the host's apt lists lack are downloaded with lists fetched into a private APT folder, updated first", (context) => {
  // The host's plain download fails; any download with the private folder's settings works.
  const { status, stderr, downloads, calls } = aptDownload(context, '[ "$1" != download ]');
  assert.equal(status, 0, stderr);
  const apt = path.join(downloads, "apt");
  const options = [`-o Dir::Etc=${apt}/etc/apt`, `-o Dir::State=${apt}/var/lib/apt`, `-o Dir::Cache=${apt}/var/cache/apt`, "-o Debug::NoLocking=1",
    `-o Dir::Etc::Parts=${apt}/etc/apt/apt.conf.d`, "-o Dir::Etc::TrustedParts=/etc/apt/trusted.gpg.d"].join(" ");
  assert.deepEqual(calls, [
    "|download tint2 hsetroot",
    `${apt}/apt.conf|${options} update -qq`,
    `${apt}/apt.conf|${options} download tint2 hsetroot`
  ]);
  assert.equal(readFileSync(path.join(apt, "apt.conf"), "utf8"), `Dir::Etc::Parts "${apt}/etc/apt/apt.conf.d";\n`);
  assert.equal(existsSync(path.join(apt, "var", "lib", "apt", "lists", "partial")), true);
});
