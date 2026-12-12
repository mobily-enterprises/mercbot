import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { tempFolder } from "../support/tempFolder.mjs";

// With MERCBOT_SANDBOX_USER set (D-49), sandboxes run as that user through sudo, which can't work inside a user
// namespace: scripts/namespace.sh runs the command outside one, saying so in MERCBOT_NAMESPACE=host, and never calls
// unshare. The real namespace.sh runs in a copy of Mercbot's scripts/ of the test's own, whose hosting script names a
// stand-in unshare that writes down that it ran and fails.
const NAMESPACE = new URL("../../scripts/namespace.sh", import.meta.url).pathname;

test("with a sandbox user, a command runs outside any namespace, told so, and unshare is never called", async (context) => {
  const root = await tempFolder(context, "mercbot-namespace-");
  mkdirSync(path.join(root, "scripts", "hosting"), { recursive: true });
  copyFileSync(NAMESPACE, path.join(root, "scripts", "namespace.sh"));
  const unshared = path.join(root, "unshared");
  writeFileSync(path.join(root, "unshare"), `#!/bin/bash\ntouch ${JSON.stringify(unshared)}\nexit 9\n`, { mode: 0o755 });
  writeFileSync(path.join(root, "scripts", "hosting", "vibe64.sh"),
    `host_check() { export MERCBOT_UNSHARE=${JSON.stringify(path.join(root, "unshare"))}; }\nhost_display_programs() { :; }\nhost_store_toolbox() { return 1; }\n`);

  const ran = spawnSync("bash", ["scripts/namespace.sh", "bash", "-c", 'echo "namespace: $MERCBOT_NAMESPACE"'], {
    cwd: root, env: { PATH: process.env.PATH, HOME: root, MERCBOT_SANDBOX_USER: "mercbot-sandbox" }, encoding: "utf8"
  });
  assert.deepEqual([ran.status, ran.stdout, ran.stderr], [0, "namespace: host\n", ""]);
  assert.equal(existsSync(unshared), false);
});
