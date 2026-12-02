import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { TOOLBOX_MOUNT_POINTS } from "../../packages/files/src/server/gvisor.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// A toolbox build keeps (scripts/build-toolbox.sh) runs scripts/toolbox-mount-points.mjs on it, which makes today's
// mount points; one a sandbox no longer mounts (/files/mine, before D-112 made it /files/chat), made by gVisor or an
// older list, would otherwise stay in /files for good, where every bot's `ls /files` shows it.
test("a toolbox kept from before loses the folders in /files no sandbox mounts any more", (context) => {
  const box = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mb-toolbox-retired-")));
  context.after(() => rmSync(box, { recursive: true, force: true }));
  mkdirSync(path.join(box, "files/mine"), { recursive: true });
  mkdirSync(path.join(box, "files/chat"), { recursive: true });
  mkdirSync(path.join(box, "opt/chrome"), { recursive: true });
  writeFileSync(path.join(box, "opt/chrome/chrome"), "");

  const made = spawnSync(process.execPath, [path.join(ROOT, "scripts/toolbox-mount-points.mjs"), box], { encoding: "utf8" });

  assert.equal(made.status, 0, made.stderr);
  assert.deepEqual(readdirSync(path.join(box, "files")).sort(), ["bot", "chat", "db", "shared"]);
  assert.deepEqual(TOOLBOX_MOUNT_POINTS.filter((point) => point.startsWith("/files/")).sort(), ["/files/bot", "/files/chat", "/files/db", "/files/shared"]);
  // Only /files is the sandboxes' alone: the toolbox's own programs elsewhere stay.
  assert.ok(statSync(path.join(box, "opt/chrome/chrome")).isFile());
});
