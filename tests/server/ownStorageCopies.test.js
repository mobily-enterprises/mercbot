import assert from "node:assert/strict";
import { watch } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { moduleClock } from "../support/moduleClock.mjs";
import { standInRclone, webdavSettings } from "../support/standInRclone.mjs";

// A home's own storage (WebDAV or Google Drive) is a working copy on each server that uses it (remoteMounts.js, D-91),
// which never outlives its use there (D-317): it's removed when the home's storage stops on that server, by the server's
// first sweep as it starts (what an earlier run left), and by the sweep every 4 minutes once the home's storage is gone
// (its home deleted, its Google Drive account removed, another place chosen: `kept`, storageSettings.js), on every
// server holding one. A stand-in `rclone` serves each home's remote control (standInRclone.mjs).
const MOUNTS = "packages/files/src/server/remoteMounts.js";
const SWEEP_MS = 4 * 60 * 1000;

/** The names in the server's folder of working copies. */
const copies = (dir) => fs.readdir(path.join(dir, "mounts")).then((names) => names.sort(), () => []);

/** Resolves once the server's working copies are `names`, checked as its folder of them changes; its watch ends with the test. */
function copiesBecome(context, dir, names) {
  return new Promise((resolve, reject) => {
    const watcher = watch(path.join(dir, "mounts"));
    context.after(() => watcher.close());
    const check = () => copies(dir).then((now) => {
      if (JSON.stringify(now) === JSON.stringify(names)) {
        watcher.close();
        resolve();
      }
    }, reject);
    watcher.on("change", check);
    watcher.on("error", reject);
    check();
  });
}

test("a home's working copy is removed from the server when its storage stops there", async (context) => {
  const { mounts, dir } = await standInRclone(context);
  const { dir: copy } = await mounts.folder("7", webdavSettings("first-password"));
  await fs.writeFile(path.join(copy, "notes.txt"), "kept in the home's own storage");
  await mounts.stop("7");
  assert.deepEqual(await copies(dir), []);
});

test("a server's first sweep removes the working copies an earlier run of it left", async (context) => {
  const { mounts, dir } = await standInRclone(context, { options: { kept: async () => new Set() } });
  await fs.mkdir(path.join(dir, "mounts", "9"), { recursive: true });
  await fs.writeFile(path.join(dir, "mounts", "9", "notes.txt"), "left by the server's last run");
  await fs.mkdir(path.join(dir, "mounts", "9.mbsync"));
  await mounts.startSweeping();
  assert.deepEqual(await copies(dir), []);
});

test("the sweep 4 minutes on stops a home's storage that's gone and removes its copy, keeping the others'", async (context) => {
  const gone = new Set();
  const { mounts, dir, events } = await standInRclone(context, {
    options: { kept: async (mounted) => new Set(mounted.map(({ homeId }) => homeId).filter((homeId) => !gone.has(homeId))) }
  });
  await mounts.folder("7", webdavSettings("home-seven"));
  await mounts.folder("8", webdavSettings("home-eight"));
  // The clock holds the sweeps' timer from here; the rclones' starts above wait on their own short pauses.
  const clock = moduleClock(context, MOUNTS);
  await mounts.startSweeping();
  gone.add("7");
  await clock.advance(SWEEP_MS);
  // The sweep's stop runs on after the clock's turn, and its end is the copy gone (a sweep that never does is the test's
  // own time limit).
  await copiesBecome(context, dir, ["8"]);
  assert.deepEqual((await events()).map(({ event, pass }) => [event, pass]), [
    ["start", "obscured:home-seven"],
    ["start", "obscured:home-eight"],
    ["stop", "obscured:home-seven"]
  ]);
});

test("a sweep that can't tell which homes' storage stays keeps every working copy in use", async (context) => {
  const { mounts, dir } = await standInRclone(context, {
    options: { kept: async () => { throw new Error("the database didn't answer"); } }
  });
  const warnings = context.mock.method(console, "warn", () => {});
  await mounts.folder("7", webdavSettings("first-password"));
  await mounts.startSweeping();
  assert.deepEqual(await copies(dir), ["7"]);
  assert.deepEqual(warnings.mock.calls.map((call) => call.arguments.join(" ")), [
    "Mercbot couldn't tell which homes' storage stays; their working copies here wait for the next sweep. the database didn't answer"
  ]);
});
