import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import { moduleClock } from "../support/moduleClock.mjs";
import { standInRclone, webdavSettings } from "../support/standInRclone.mjs";

// A home's own storage is reached through an rclone of its own (remoteMounts.js folder, D-80): started on its first use,
// started again when the home's settings changed (the old one stopped first), and shared by uses that ask while it
// starts; one whose remote control never answers is killed, and the home told its storage couldn't be opened. A Google
// Drive can't be opened before the server listens, as its rclone asks the server for its keys. A stand-in `rclone`,
// first on PATH, answers `obscure` and serves its remote control on the socket it's given, noting each start and stop
// (standInRclone.mjs).
const MOUNTS = "packages/files/src/server/remoteMounts.js";

test("a home's storage asked for with changed settings stops its rclone, then starts one with the new settings", async (context) => {
  const { mounts, events } = await standInRclone(context);
  await mounts.folder("7", webdavSettings("first-password"));
  await mounts.folder("7", webdavSettings("second-password"));
  const noted = await events();
  assert.deepEqual(noted.map(({ event, pass }) => [event, pass]), [
    ["start", "obscured:first-password"],
    ["stop", "obscured:first-password"],
    ["start", "obscured:second-password"]
  ]);
  assert.equal(noted[1].pid, noted[0].pid, "the first rclone stopped");
  assert.notEqual(noted[2].pid, noted[0].pid);
});

test("a home's storage asked for again with the same settings uses the rclone it has", async (context) => {
  const { mounts, events } = await standInRclone(context);
  const first = await mounts.folder("7", webdavSettings("first-password"));
  const again = await mounts.folder("7", webdavSettings("first-password"));
  assert.equal(again.tree, first.tree);
  assert.deepEqual((await events()).map(({ event }) => event), ["start"]);
});

test("two uses of a home's storage asked for together share one rclone's start", async (context) => {
  const { mounts, events } = await standInRclone(context);
  const [one, two] = await Promise.all([mounts.folder("7", webdavSettings("first-password")), mounts.folder("7", webdavSettings("first-password"))]);
  assert.equal(one.tree, two.tree);
  assert.deepEqual((await events()).map(({ event }) => event), ["start"]);
});

/** The processes remoteMounts.js starts from here on, as Node holds them, so the test waits on their own exit. */
function spawned(context) {
  const children = [];
  const spawn = childProcess.spawn;
  context.mock.method(childProcess, "spawn", (...args) => {
    const child = spawn(...args);
    children.push(child);
    return child;
  });
  syncBuiltinESMExports();
  context.after(() => {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return children;
}

// It's asked 100 times, 150 ms apart (15 s), on a clock the test moves.
test("a home's storage whose rclone never answers is refused as not opened now, and that rclone is killed", async (context) => {
  const { mounts, events } = await standInRclone(context, { serves: false });
  const children = spawned(context);
  const clock = moduleClock(context, MOUNTS);
  const opening = mounts.folder("7", webdavSettings("first-password"));
  const refused = assert.rejects(opening, { message: "Your storage couldn't be opened right now." });
  // The rclone is running before the clock moves: it notes its start as it begins.
  while (!(await events()).length) await new Promise((resolve) => setImmediate(resolve));
  for (let tries = 0; tries < 100; tries += 1) await clock.passTimeout(150);
  await refused;
  const rclones = children.filter((child) => child.spawnargs[1] === "rcd");
  assert.equal(rclones.length, 1, "one rclone started");
  const [rclone] = rclones;
  // Killed, it has ended once Node has heard it: its exit, awaited unless already heard.
  if (rclone.exitCode === null && rclone.signalCode === null) await once(rclone, "exit");
  assert.equal(rclone.signalCode, "SIGKILL", "the rclone that never answered was killed");
  assert.deepEqual((await events()).map(({ event }) => event), ["start"], "it was killed, not asked to stop");
});

test("a home's Google Drive asked for before the server listens is refused, starting nothing", async (context) => {
  const { mounts, events } = await standInRclone(context);
  await assert.rejects(mounts.folder("7", { kind: "drive", accountId: "41", folderId: "folder-1" }), { message: "This server isn't listening yet." });
  assert.deepEqual(await events(), []);
});
