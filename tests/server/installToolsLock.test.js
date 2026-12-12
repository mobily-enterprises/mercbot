import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { tempFolder } from "../support/tempFolder.mjs";

// scripts/install-tools.sh installs one at a time per tools' store (D-70): an install that finds the store's lock held
// says it waits, and installs nothing until the lock is let go. It runs whole here in a copy of Mercbot's scripts/ of
// the test's own, with the real tools-store.sh on a store of the test's (MERCBOT_TOOLS_STORE); namespace.sh's check and
// the hosting script are stand-ins that pass, and curl writes down each address it is asked for and fails, so the
// install's first download, once it has the lock, is where it ends.
const SCRIPTS = new URL("../../scripts/", import.meta.url).pathname;

/** Resolves with the first output of `stream` that makes `done(all said so far)` true. */
const said = (stream, done) => new Promise((resolve) => {
  let text = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    text += chunk;
    if (done(text)) resolve(text);
  });
});

test("an install that finds another install's lock on the store says it waits, and installs nothing until it is let go", async (context) => {
  const root = await tempFolder(context, "mercbot-install-lock-");
  for (const dir of ["scripts/hosting/lib", "bin", "store"]) mkdirSync(path.join(root, dir), { recursive: true });
  for (const file of ["install-tools.sh", "tools-store.sh"]) copyFileSync(path.join(SCRIPTS, file), path.join(root, "scripts", file));
  writeFileSync(path.join(root, "scripts", "namespace.sh"), "exit 0\n");
  writeFileSync(path.join(root, "scripts", "hosting", "vibe64.sh"), "host_store_toolbox() { return 1; }\n");
  writeFileSync(path.join(root, "scripts", "hosting", "lib", "ubuntu.sh"), "");
  const calls = path.join(root, "calls");
  writeFileSync(calls, "");
  writeFileSync(path.join(root, "bin", "curl"), '#!/bin/bash\nfor arg; do last="$arg"; done\necho "curl $last" >>"$CALLS"\nexit 22\n', { mode: 0o755 });
  const store = path.join(root, "store");
  const env = { PATH: `${path.join(root, "bin")}:${process.env.PATH}`, HOME: root, CALLS: calls, MERCBOT_TOOLS_STORE: store };

  // Another install, holding the store's lock until the test lets it go.
  const other = spawn("flock", [path.join(store, ".lock"), "bash", "-c", "echo holding; read"], { env, stdio: ["pipe", "pipe", "inherit"] });
  context.after(() => other.kill());
  await said(other.stdout, (text) => text === "holding\n");

  const install = spawn("bash", [path.join(root, "scripts", "install-tools.sh")], { env, stdio: ["ignore", "pipe", "pipe"] });
  const ended = new Promise((resolve) => install.on("exit", resolve));
  const stderr = said(install.stderr, (text) => text.includes("Downloading "));
  // What it says first, a whole line, while the other install holds the lock.
  assert.equal(await said(install.stderr, (text) => text.endsWith("\n")), "Waiting for another install of Mercbot's tools to finish.\n");
  assert.equal(readFileSync(calls, "utf8"), "", "nothing downloaded while the other install holds the lock");

  other.stdin.end("\n");
  const [status, error] = await Promise.all([ended, stderr]);
  assert.equal(status, 22, "the install went on to its first download, which curl failed");
  assert.match(error, /^Waiting for another install of Mercbot's tools to finish\.\nDownloading rclone-v[\d.]+-linux-amd64\.deb\.\n/u);
  assert.match(readFileSync(calls, "utf8"), /^curl https:\/\/github\.com\/rclone\/rclone\/releases\/download\/v[\d.]+\/rclone-v[\d.]+-linux-amd64\.deb\n$/u);
});
