import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { program } from "../../packages/computer/src/server/desktop.js";
import { displayMounts, startDesktopSandbox } from "../../packages/computer/src/server/desktopSandbox.js";
import { BASICS, useProcessEnv } from "../support/programEnv.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { xvfbDisplay } from "../support/xvfbDisplay.mjs";

// Every computer's display is a socket in /tmp/.X11-unix (Xvfb's X<display>), and Xvfb asks a program on the same
// machine for no key. A computer's sandbox is given its own display's socket and nothing else of that folder, so a
// program in it (a page that broke out of Chrome, a document an office app opened) can't reach another chat's screen.
// gVisor's runsc is a stand-in that keeps the sandbox's spec; tests/server/toolbox/desktopDisplays.toolbox.js tries the
// other display from inside a real sandbox.
const XVFB = process.env.MERCBOT_XVFB || program(process.env, "Xvfb");

/** The spec of a desktop sandbox started for `display`, its runsc a stand-in that keeps it. */
async function specFor(context, display) {
  const dir = await tempFolder(context, "mb-dsock-");
  const scratch = path.join(dir, "tmp");
  const profile = path.join(dir, "profile");
  await Promise.all([mkdir(scratch), mkdir(profile)]);
  const runsc = path.join(dir, "runsc");
  const kept = path.join(dir, "spec.json");
  await writeFile(runsc, `#!/bin/sh
while [ "$#" -gt 0 ]; do
  if [ "$1" = --bundle ]; then cp "$2/config.json" '${kept}'; fi
  shift
done
exit 0
`);
  await chmod(runsc, 0o755);
  const env = { ...BASICS, TMPDIR: scratch, MERCBOT_RUNSC: runsc, MERCBOT_TOOLS_DIR: path.join(dir, "tools"), MERCBOT_TOOLBOX_DIR: path.join(dir, "no-toolbox") };
  useProcessEnv(context, env);
  const box = await startDesktopSandbox({ runtimeEnv: env, computerId: "displays", display, profile, folders: null });
  context.after(() => box.stop());
  return JSON.parse(await readFile(kept, "utf8"));
}

/** The spec's mounts from the displays' socket folder, or in it. */
const displayMountsOf = (spec) => spec.mounts.filter((mount) => mount.destination.startsWith("/tmp/.X11-unix") || mount.source.startsWith("/tmp/.X11-unix"));

test("a computer's sandbox is given its own display's socket alone, read only and starting nothing, never the folder of every display", { skip: XVFB ? false : "Xvfb isn't installed" }, async (context) => {
  const own = await xvfbDisplay(context, XVFB);
  const other = await xvfbDisplay(context, XVFB);
  const socket = `/tmp/.X11-unix/X${own}`;
  assert.deepEqual(displayMountsOf(await specFor(context, own)), [
    { destination: socket, type: "bind", source: socket, options: ["rbind", "ro", "noexec", "nosuid", "nodev"] }
  ], `display ${other}'s socket isn't given`);
});

test("a computer's sandbox whose display has no socket is given nothing of the displays' folder", async (context) => {
  // No X server holds a display this far up (computerRoom.js picks from 100 to 999).
  assert.deepEqual(displayMountsOf(await specFor(context, 59_999)), []);
});

test("a display that isn't a display's number gives a sandbox no socket", () => {
  for (const display of ["0", "0/../../../run/user", -1, 1.5, null, undefined, Number.NaN]) {
    assert.deepEqual(displayMounts(display), [], String(display));
  }
});
