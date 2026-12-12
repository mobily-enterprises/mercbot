import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The toolbox's install runs inside gVisor (runsc --rootless), where only the builder maps, as root. What
// scripts/build-toolbox.sh unpacks into the toolbox before that (Ubuntu's base, Node.js) must therefore belong to the
// builder: GNU tar run as root keeps the archive's owners (Ubuntu's base has /etc/gshadow 0:42, /var/log/wtmp 0:43), and
// a Workspace setup that runs as uid 0 (rootless podman) then built a toolbox whose package scripts failed (fchownat
// EPERM, useradd unable to write /etc/shadow).
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extractions = readFileSync(path.join(ROOT, "scripts/build-toolbox.sh"), "utf8").split("\n").filter((line) => line.startsWith("tar -x"));

test("build-toolbox.sh unpacks Ubuntu's base and Node.js into the toolbox, and nothing else, with tar", () => {
  assert.equal(extractions.length, 2);
  assert.match(extractions[0], /^tar -xzf "\$BOX\/downloads\/\$BASE" -C "\$NEW" /u);
  assert.match(extractions[1], /^tar -xJf "\$node_file" -C "\$NEW\/usr\/local" /u);
});

// Run as root: the builder itself when it is uid 0, else root of a user namespace of its own (unshare -r), which maps
// only the builder, as gVisor does, so tar keeping 42 or 43 fails there as it would leave them as root.
test("the toolbox's base and Node.js unpacked as root belong to the builder, whatever owners their archives give", (t) => {
  const asRoot = process.getuid() === 0 ? [] : ["unshare", "-r"];
  // Covered where the host allows unshare -r (npm test on the Vibe64 VPS does), and by the toolbox build itself
  // (npm run tools:install), whose install in gVisor fails on the owners tar kept.
  if (asRoot.length && spawnSync("unshare", ["-r", "true"]).status !== 0) {
    return t.skip("this host lets no process make a user namespace (unshare -r): covered by npm test on a host that allows it, " +
      "such as the Vibe64 VPS, and by npm run tools:install, whose install in gVisor fails on the owners tar kept");
  }
  const place = mkdtempSync(path.join(os.tmpdir(), "mb-toolbox-owners-"));
  try {
    const base = path.join(place, "base");
    const node = path.join(place, "node/node-v26");
    for (const dir of ["etc", "var/log", "usr/local"]) mkdirSync(path.join(base, dir), { recursive: true });
    writeFileSync(path.join(base, "etc/gshadow"), "root:*::\n");
    writeFileSync(path.join(base, "var/log/wtmp"), "");
    mkdirSync(path.join(node, "bin"), { recursive: true });
    writeFileSync(path.join(node, "bin/node"), "node\n");
    const pack = (args) => assert.equal(spawnSync("tar", args, { encoding: "utf8" }).status, 0, args.join(" "));
    mkdirSync(path.join(place, "box/downloads"), { recursive: true });
    pack(["-czf", path.join(place, "box/downloads/base.tar.gz"), "--numeric-owner", "--owner=0", "--group=42", "-C", base, "."]);
    pack(["-cJf", path.join(place, "node.tar.xz"), "--numeric-owner", "--owner=1000", "--group=43", "-C", path.join(place, "node"), "node-v26"]);
    const toolbox = path.join(place, "box/rootfs.new");
    mkdirSync(toolbox);
    const run = spawnSync(asRoot[0] || "bash", [...asRoot.slice(1), ...(asRoot.length ? ["bash"] : []), "-c", `set -e\n${extractions.join("\n")}`], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, BOX: path.join(place, "box"), BASE: "base.tar.gz", NEW: toolbox, node_file: path.join(place, "node.tar.xz") }
    });
    assert.equal(run.status, 0, run.stderr);
    const owners = new Set();
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name);
        const { uid, gid } = lstatSync(file);
        owners.add(`${uid}:${gid}`);
        if (lstatSync(file).isDirectory()) walk(file);
      }
    };
    walk(toolbox);
    assert.deepEqual([...owners], [`${process.getuid()}:${process.getgid()}`]);
    assert.equal(readFileSync(path.join(toolbox, "usr/local/bin/node"), "utf8"), "node\n");
  } finally {
    rmSync(place, { recursive: true, force: true });
  }
});
