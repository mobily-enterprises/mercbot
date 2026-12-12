import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { TOOLBOX_MOUNT_POINTS } from "../../packages/files/src/server/gvisor.js";
import { makeMountPoints } from "../../packages/files/src/server/storeToolbox.js";
import { tempFolder } from "../support/tempFolder.mjs";

// A toolbox kept from before D-112 still has /files/mine, which no sandbox mounts any more: /files holds nothing but the
// sandboxes' folders, so making the mount points (makeMountPoints, which scripts/build-toolbox.sh runs on a toolbox it
// already has) takes it away, or every bot would see it there.
test("making a toolbox's mount points takes away a /files folder no sandbox mounts any more", async (context) => {
  const root = await tempFolder(context, "mercbot-old-toolbox-");
  mkdirSync(path.join(root, "files", "mine"), { recursive: true });
  writeFileSync(path.join(root, "files", "mine", "left.txt"), "from before");
  mkdirSync(path.join(root, "files", "chat"), { recursive: true });
  writeFileSync(path.join(root, "files", "chat", "kept.txt"), "a mount point's own");

  makeMountPoints(root);

  const files = TOOLBOX_MOUNT_POINTS.filter((point) => point.startsWith("/files/")).map((point) => point.slice("/files/".length));
  assert.deepEqual(readdirSync(path.join(root, "files")).sort(), [...files].sort());
  assert.deepEqual(readdirSync(path.join(root, "files", "chat")), ["kept.txt"], "a mount point that was there stays as it was");
});
