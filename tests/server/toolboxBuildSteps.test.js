import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { tempFolder } from "../support/tempFolder.mjs";

// scripts/build-toolbox.sh, run whole in a copy of Mercbot's scripts/ of the test's own with the real tools-store.sh,
// whose store is the test's (MERCBOT_TOOLS_STORE). What would reach the host or the network is a stand-in that writes
// down that it ran: namespace.sh's check and the hosting script's steps pass, curl "downloads" a small archive of the
// test's own for each download (sha256sum's check takes it, its other uses are the real one's), the install inside
// gVisor (toolbox_run) records in the toolbox's dpkg status every package but those MISSING names, and the mount points'
// script only says it ran. The build's other programs are this computer's, all but those a test takes away.
const SCRIPTS = new URL("../../scripts/", import.meta.url).pathname;

const STAND_INS = {
  "scripts/namespace.sh": "exit 0\n",
  "scripts/hosting/vibe64.sh": 'host_check() { :; }\nhost_toolbox_packages() { echo "host_toolbox_packages" >>"$CALLS"; }\n',
  "scripts/toolbox-run.sh": `toolbox_run() { # runsc state box rootfs
  echo "toolbox_run" >>"$CALLS"
  mkdir -p "$4/var/lib/dpkg" "$4/usr/bin" "$4/usr/lib/x86_64-linux-gnu" "$4/etc"
  for package in "\${PACKAGES[@]}"; do
    case " \${MISSING:-} " in *" $package "*) ;; *) printf 'Package: %s\\nStatus: install ok installed\\n\\n' "$package" ;; esac
  done >"$4/var/lib/dpkg/status"
  [ -n "\${NO_TMUX:-}" ] || { touch "$4/usr/bin/tmux"; touch "$4/usr/lib/x86_64-linux-gnu/libutempter.so.0"; }
}
`,
  "scripts/toolbox-mount-points.mjs": 'import { appendFileSync } from "node:fs";\nappendFileSync(process.env.CALLS, `mount points ${process.argv[2]}\\n`);\n'
};

const SHIMS = {
  curl: `for arg; do last="$arg"; done
echo "curl $last" >>"$CALLS"
while [ "$#" -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done
case "$last" in *.tar.gz) cp "$ARCHIVE_GZ" "$out" ;; *.tar.xz) cp "$ARCHIVE_XZ" "$out" ;; *) echo "a download" >"$out" ;; esac`,
  sha256sum: '[ "${1:-}" != -c ] || { cat >/dev/null; exit 0; }\nPATH="${PATH#*:}" exec sha256sum "$@"'
};

/**
 * This computer's programs, as links in one folder, but those `without` names: the folder after the stand-ins on the
 * build's PATH.
 */
function programsWithout(root, without) {
  const dir = path.join(root, "programs");
  mkdirSync(dir);
  const linked = new Set(without);
  for (const from of process.env.PATH.split(":").filter(Boolean)) {
    if (!existsSync(from) || !statSync(from).isDirectory()) continue;
    for (const name of readdirSync(from)) {
      if (linked.has(name)) continue;
      linked.add(name);
      symlinkSync(path.join(from, name), path.join(dir, name));
    }
  }
  return dir;
}

/** A copy of Mercbot's folder, as described above, and a way to run its build-toolbox.sh. */
async function checkout(context, { without = [] } = {}) {
  const root = await tempFolder(context, "mercbot-toolbox-build-");
  for (const file of ["build-toolbox.sh", "tools-store.sh"]) {
    mkdirSync(path.join(root, "scripts"), { recursive: true });
    copyFileSync(path.join(SCRIPTS, file), path.join(root, "scripts", file));
  }
  for (const [file, text] of Object.entries(STAND_INS)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  mkdirSync(path.join(root, ".tools", "bin"), { recursive: true });
  writeFileSync(path.join(root, ".tools", "bin", "runsc"), "", { mode: 0o755 });
  const shims = path.join(root, "shims");
  mkdirSync(shims);
  for (const [name, body] of Object.entries(SHIMS)) writeFileSync(path.join(shims, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  // Ubuntu's base and Node's archive: a folder each, as theirs unpack (Node's with its top folder, stripped).
  const made = path.join(root, "made");
  mkdirSync(path.join(made, "base", "etc"), { recursive: true });
  mkdirSync(path.join(made, "base", "usr", "local"), { recursive: true });
  writeFileSync(path.join(made, "base", "etc", "os-release"), "NAME=Ubuntu\n");
  mkdirSync(path.join(made, "node", "bin"), { recursive: true });
  writeFileSync(path.join(made, "node", "bin", "node"), "");
  const archive = (args) => assert.equal(spawnSync("tar", args, { cwd: made }).status, 0);
  archive(["-czf", "base.tar.gz", "-C", "base", "."]);
  archive(["-cJf", "node.tar.xz", "node"]);
  const store = path.join(root, "store");
  const calls = path.join(root, "calls");
  const PATH = `${shims}:${programsWithout(root, without)}`;

  /** Runs the build; answers its status, its output, and what the stand-ins wrote down. */
  const build = (env = {}) => {
    writeFileSync(calls, "");
    const ran = spawnSync("bash", [path.join(root, "scripts", "build-toolbox.sh")], {
      cwd: root,
      env: { PATH, HOME: root, CALLS: calls, MERCBOT_TOOLS_STORE: store, ARCHIVE_GZ: path.join(made, "base.tar.gz"), ARCHIVE_XZ: path.join(made, "node.tar.xz"), ...env },
      encoding: "utf8"
    });
    return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr, calls: readFileSync(calls, "utf8").trim().split("\n").filter(Boolean) };
  };
  return { root, store, build };
}

/** The toolbox's stamp files under `root`, wherever the store put the toolbox. */
function stampsUnder(root) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name === "mercbot-toolbox") found.push(file);
    }
  };
  walk(root);
  return found;
}

test("a build whose packages didn't all install refuses, naming them on one line, and leaves no toolbox stamped as built", async (context) => {
  const { root, build } = await checkout(context);
  const refused = build({ MISSING: "pandoc jq" });
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, "");
  assert.ok(refused.stderr.endsWith("\nInstalling the packages in the toolbox.\nThe toolbox is missing: jq pandoc\n"), refused.stderr);
  assert.ok(refused.calls.includes("toolbox_run"));
  assert.deepEqual(stampsUnder(root), []);
  assert.equal(existsSync(path.join(root, ".tools", "toolbox", "rootfs")), false);
});

test("a build whose tmux can't run, its library missing, refuses, naming tmux, and leaves no toolbox stamped as built", async (context) => {
  const { root, build } = await checkout(context);
  const refused = build({ NO_TMUX: "1" });
  assert.equal(refused.status, 1);
  assert.ok(refused.stderr.endsWith("\nInstalling the packages in the toolbox.\nThe toolbox is missing: tmux\n"), refused.stderr);
  assert.deepEqual(stampsUnder(root), []);
});

test("a checkout's toolbox from before the store, with the current stamp, moves into the store and isn't built again", async (context) => {
  // The current stamp, from a toolbox this checkout's build makes.
  const first = await checkout(context);
  const built = first.build();
  assert.equal(built.status, 0, built.stderr);
  const [stampFile] = stampsUnder(first.root);
  const stamp = readFileSync(stampFile, "utf8");

  const { root, build } = await checkout(context);
  const old = path.join(root, ".tools", "toolbox", "rootfs");
  mkdirSync(path.join(old, "etc"), { recursive: true });
  writeFileSync(path.join(old, "etc", "mercbot-toolbox"), stamp);
  writeFileSync(path.join(old, "kept.txt"), "the old toolbox's");
  mkdirSync(path.join(root, ".tools", "toolbox", "downloads"));
  const moved = build();
  assert.deepEqual([moved.status, moved.stdout, moved.stderr], [0, "", ""]);
  const [box] = [path.join(root, "store"), path.join(root, ".tools", "store")].filter((store) => existsSync(store))
    .flatMap((store) => stampsUnder(store)).map((file) => path.dirname(path.dirname(file)));
  assert.deepEqual(moved.calls, [`mount points ${box}`], "nothing downloaded, nothing installed");
  assert.equal(readFileSync(path.join(box, "kept.txt"), "utf8"), "the old toolbox's");
  assert.equal(readFileSync(path.join(old, "kept.txt"), "utf8"), "the old toolbox's", ".tools links the store's toolbox");
  assert.deepEqual(readdirSync(path.join(root, ".tools", "toolbox")), ["rootfs"], "the checkout's other build folders go");
});

/** A default access list on `dir` letting this process's group in, set as setfacl -d -m g:<gid>:rwx would. */
const setGroupAcl = (dir) => spawnSync("python3", ["-c", `import os, struct, sys
entry = lambda tag, perm, id=0xFFFFFFFF: struct.pack("<HHI", tag, perm, id)
acl = struct.pack("<I", 2) + entry(1, 7) + entry(4, 7) + entry(8, 7, os.getgid()) + entry(0x10, 7) + entry(0x20, 5)
os.setxattr(sys.argv[1], "system.posix_acl_default", acl)`, dir], { encoding: "utf8" });
function groupAcl(dir) {
  const set = setGroupAcl(dir);
  assert.equal(set.status, 0, set.stderr);
}

// The python3 test sets its access lists itself, which needs python3 and a temporary folder whose filesystem keeps
// them (some tmpfs and overlay mounts don't): checked once as the file loads, on a folder of its own, so a host that
// can't is told why the test didn't run rather than failing it. The toolbox part's machines have both.
const aclProbe = mkdtempSync(path.join(os.tmpdir(), "mercbot-acl-probe-"));
const aclTried = setGroupAcl(aclProbe);
rmSync(aclProbe, { recursive: true, force: true });
const aclSkip = aclTried.status === 0 ? false
  : `this host can't set an access list on a temporary folder (${String(aclTried.error?.message || aclTried.stderr).trim().split("\n").at(-1)})`;

/** The files and folders under `dir` that carry an access list. */
function withAcls(dir) {
  const listed = spawnSync("python3", ["-c", `import os, sys
for top, dirs, files in os.walk(sys.argv[1]):
    for p in [top] + [os.path.join(top, n) for n in dirs + files]:
        if any(n.startswith("system.posix_acl") for n in os.listxattr(p, follow_symlinks=False)): print(p)`, dir], { encoding: "utf8" });
  assert.equal(listed.status, 0, listed.stderr);
  return listed.stdout.split("\n").filter(Boolean);
}

test("on a host without setfacl, the build takes the access lists off the toolbox's folder with python3", { skip: aclSkip }, async (context) => {
  const { root, store, build } = await checkout(context, { without: ["setfacl"] });
  mkdirSync(store);
  mkdirSync(path.join(root, ".tools", "store"));
  for (const dir of [store, path.join(root, ".tools", "store")]) groupAcl(dir);
  const built = build();
  assert.equal(built.status, 0, built.stderr);
  const [stampFile] = [store, path.join(root, ".tools", "store")].flatMap((dir) => stampsUnder(dir));
  const rootfs = path.dirname(path.dirname(stampFile));
  assert.ok(existsSync(path.join(rootfs, "etc", "os-release")), "Ubuntu's base is in the toolbox");
  assert.deepEqual(withAcls(rootfs), []);
});

test("on a host with neither setfacl nor python3, the build refuses, saying so, before getting any package", async (context) => {
  const { root, build } = await checkout(context, { without: ["setfacl", "python3"] });
  const refused = build();
  assert.equal(refused.status, 1);
  assert.ok(refused.stderr.endsWith(
    "\nThe toolbox's folder has access lists (ACLs) gVisor can't keep, and this host has neither setfacl nor python3 to remove them.\n"), refused.stderr);
  assert.ok(!refused.calls.includes("host_toolbox_packages"), "no package is got");
  assert.deepEqual(stampsUnder(root), []);
});
