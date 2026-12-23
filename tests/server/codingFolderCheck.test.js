import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { __testables } from "../../packages/computer/src/server/codingSandbox.js";
import { tempFolder } from "../support/tempFolder.mjs";

// A coding run's folder check (D-77, codingSandbox.js `marked`): before a project's folder is mounted into the sandbox,
// a mark written there must be found through the very path the mount takes, so a folder swapped for a link (a bot's
// command could swap it while the run starts) is refused rather than mounting where the link leads. Plain files, no
// sandbox: the sandbox itself is tests/server/toolbox/codingSandbox.toolbox.js's.

const { marked } = __testables;

test("the folder check: a mark is found only where the folder really is", async (context) => {
  // Link-free, as the folders a coding sandbox is given always are.
  const root = await realpath(await tempFolder(context, "mb-coding-folder-"));
  const project = path.join(root, "project");
  await mkdir(project);
  await mkdir(path.join(root, "other"));
  await writeFile(path.join(project, ".mercbot-x"), "");
  assert.equal(await marked([project], ".mercbot-x"), true);
  assert.equal(existsSync(path.join(project, ".mercbot-x")), false, "the mark goes once found");
  assert.equal(await marked([project], ".mercbot-x"), false, "nor is a missing one found");
  // The folder swapped for a link, as a bot's command could do while a run starts: the mount would
  // have gone where the link leads, with the mark there.
  await writeFile(path.join(root, "other", ".mercbot-y"), "");
  await rm(project, { recursive: true });
  await symlink(path.join(root, "other"), project);
  assert.equal(await marked([project], ".mercbot-y"), false);
  // A folder above it swapped for a link: the path still opens as a folder, but another one.
  const above = path.join(root, "above");
  await mkdir(path.join(above, "site"), { recursive: true });
  await mkdir(path.join(root, "elsewhere", "site"), { recursive: true });
  await writeFile(path.join(root, "elsewhere", "site", ".mercbot-z"), "");
  await rm(above, { recursive: true });
  await symlink(path.join(root, "elsewhere"), above);
  assert.equal(await marked([path.join(above, "site")], ".mercbot-z"), false);
});
