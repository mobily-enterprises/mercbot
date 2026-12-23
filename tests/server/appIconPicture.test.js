import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createAppIcon } from "../../packages/apps/src/server/appIcon.js";

// A bot's picture for an app's tile (appIcon.js putPicture) is kept with the home's Database files before the tile is
// saved: when the save fails, the picture just written goes too, so no file is left that no record holds (D-130). The
// apps' rows, activity trail and Database files are stood in for.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);

test("a bot's picture whose tile couldn't be saved is removed again, and the failure is said", async (context) => {
  const folder = await mkdtemp(path.join(tmpdir(), "app-icon-"));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const source = path.join(folder, "tile.png");
  await writeFile(source, PNG);
  const removed = [];
  const failure = new Error("The save was refused.");
  const icon = createAppIcon({
    resources: { apps: { withTransaction: async () => { throw failure; } }, auditEvents: {} },
    apps: { find: async () => ({ id: "a_1", slug: "stays", name: "Stays", icon: "check", color: "#1E5BD8", picture: null }) },
    files: () => ({
      write: async () => ({ path: "app-pictures/a_1/tile.png" }),
      remove: async (homeId, written) => removed.push([homeId, written])
    })
  });
  const options = { context: { workspace: { id: "5" } } };
  await assert.rejects(icon.putPicture({ type: "bot", id: "3", name: "Iris" }, "stays", { source, name: "tile.png" }, options), failure);
  assert.deepEqual(removed, [["5", "app-pictures/a_1/tile.png"]]);
});
