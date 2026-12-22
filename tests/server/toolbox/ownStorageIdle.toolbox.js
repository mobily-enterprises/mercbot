// jskit-test: by-name - runs the bots' real sandboxes (gVisor, rclone, office apps), so only test:toolbox runs it
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { toolsDir } from "../../../packages/files/src/server/gvisor.js";
import { createRemoteMounts } from "../../../packages/files/src/server/remoteMounts.js";
import { moduleClock } from "../../support/moduleClock.mjs";
import { rclonePath, toolboxSkip } from "../../support/toolbox.mjs";

// A home's own storage (remoteMounts.js) runs an rclone and pushes its working copy every 2 s while it's used; ten
// minutes with no use and nothing to send, it stops both, keeping its working copy, and its next use (or a change in
// its folder, an open computer saving a file) starts them again. The storage is a WebDAV stand-in on this machine
// (the toolbox's own rclone serving a folder); the mount's clock is moved (moduleClock), never waited out.
const TEN_MINUTES = 10 * 60 * 1000;
const PUSH_EVERY_MS = 2000;
const ENV = { PATH: process.env.PATH, MERCBOT_TOOLS_DIR: toolsDir(process.env) };

/**
 * A WebDAV storage on loopback serving a folder of its own; `stop()` and `start()` take it away and bring it back, and
 * `pause()` and `resume()` hold its answers (a storage slow to answer) and let them go.
 */
async function standInDav(context) {
  const served = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-dav-"));
  let child = null;
  let address = "127.0.0.1:0";
  async function start() {
    child = spawn(rclonePath(ENV), ["serve", "webdav", served, "--addr", address, "--config", "/dev/null"], { stdio: ["ignore", "ignore", "pipe"] });
    let said = "";
    for await (const chunk of child.stderr) {
      said += chunk;
      const found = /started on \[http:\/\/([^/\]]+)\//u.exec(said);
      if (found) {
        address = found[1];
        child.stderr.resume();
        return;
      }
    }
    throw new Error(`The stand-in WebDAV didn't start: ${said}`);
  }
  async function stop() {
    const ending = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    await ending;
  }
  await start();
  context.after(async () => {
    if (child.exitCode === null) await stop();
    await fs.rm(served, { recursive: true, force: true });
  });
  const pause = () => child.kill("SIGSTOP");
  const resume = () => child.kill("SIGCONT");
  return {
    url: `http://${address}/`, served: path.join(served, "Mercbot"), start, stop, pause, resume,
    running: () => child.exitCode === null && child.signalCode === null
  };
}

/** This process's child processes still running: the stand-in's and the mount's rclone. */
const children = () => process.getActiveResourcesInfo().filter((kind) => kind === "ProcessWrap").length;

/** Waits, a turn of the event loop at a time, until `check` holds (real processes and files, for at most 15 s). */
async function until(check, why) {
  const deadline = Date.now() + 15_000;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, why);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Runs the mount's `work`, moving its clock past each short pause it takes on the way: while it waits for its rclone, a
 * real process, to start answering, that process gets real time to start in.
 */
async function moving(clock, work) {
  let done = false;
  const going = work.finally(() => (done = true));
  while (!done) {
    if (clock.timeouts()) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await clock.advance(150);
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return going;
}

/**
 * Moves the clock a push at a time until `check` holds: a push still under way when a tick comes makes that tick start
 * none, so the save goes with a later one (real processes and files, for at most 15 s).
 */
async function pushed(clock, check, why) {
  const deadline = Date.now() + 15_000;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, why);
    for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    if (!(await check())) await clock.advance(PUSH_EVERY_MS);
  }
}

/** Moves the clock a push at a time until the mount's rclone has stopped (its last push sees the time it ended at). */
async function asleep(clock, rclones, why) {
  const deadline = Date.now() + 15_000;
  while (rclones() !== 0) {
    assert.ok(Date.now() < deadline, why);
    for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    if (rclones() !== 0) await clock.advance(PUSH_EVERY_MS);
  }
}

async function mounted(context) {
  const base = children();
  const dav = await standInDav(context);
  const clock = moduleClock(context, "remoteMounts.js", { dates: true });
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-own-idle-"));
  const mounts = createRemoteMounts({ env: ENV, dataDir });
  context.after(async () => {
    await moving(clock, mounts.closeAll());
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const settings = { kind: "webdav", url: dav.url, user: "", password: "", vendor: "other" };
  const open = () => moving(clock, mounts.folder("3", settings));
  const settle = () => moving(clock, mounts.settle("3"));
  return { dav, clock, mounts, open, settle, rclones: () => children() - base - (dav.running() ? 1 : 0) };
}

test("a home's own storage stops its rclone and push loop after 10 minutes unused, and its next use starts them on the same working copy", { skip: toolboxSkip(["rclone"]) }, async (context) => {
  const { dav, clock, open, settle, rclones } = await mounted(context);

  const { dir } = await open();
  await fs.writeFile(path.join(dir, "a.txt"), "first");
  await settle();
  assert.equal(await fs.readFile(path.join(dav.served, "a.txt"), "utf8"), "first");
  assert.equal(rclones(), 1, "its rclone runs");
  assert.equal(clock.pending.size, 1, "its push loop runs");

  await clock.advance(TEN_MINUTES - PUSH_EVERY_MS);
  assert.equal(rclones(), 1, "short of 10 minutes it's still running");
  await asleep(clock, rclones, "after 10 unused minutes its rclone stops");
  assert.equal(clock.pending.size, 0, "and its push loop with it");

  // Its next use starts them again, on the working copy it kept.
  const again = await open();
  assert.equal(again.dir, dir);
  assert.equal(rclones(), 1);
  assert.equal(clock.pending.size, 1);
  assert.equal(await fs.readFile(path.join(dir, "a.txt"), "utf8"), "first", "the working copy is kept, not fetched afresh");
  await fs.writeFile(path.join(dir, "b.txt"), "second");
  await settle();
  assert.equal(await fs.readFile(path.join(dav.served, "b.txt"), "utf8"), "second");

  // A file saved in its folder while it sleeps (an open computer) wakes it, and reaches the storage.
  await clock.advance(TEN_MINUTES);
  await asleep(clock, rclones, "it sleeps again");
  await fs.writeFile(path.join(dir, "c.txt"), "third");
  await until(() => rclones() === 1, "a change in its folder wakes it");
  await settle();
  assert.equal(await fs.readFile(path.join(dav.served, "c.txt"), "utf8"), "third", "the change made while it slept reaches the storage");
});

test("a change sent is use, and a mount with a change it can't send stays running", { skip: toolboxSkip(["rclone"]) }, async (context) => {
  const { dav, clock, open, settle, rclones } = await mounted(context);
  const { dir } = await open();
  await settle();

  // A file saved at 9 minutes is pushed: the 10 minutes start again from there. It lands while a push is still under
  // way (the storage slow to answer), so the tick after it starts none, and a later tick sends it.
  await clock.advance(TEN_MINUTES - 60_000);
  dav.pause();
  await clock.advance(PUSH_EVERY_MS);
  await fs.writeFile(path.join(dir, "late.txt"), "saved late");
  await clock.advance(PUSH_EVERY_MS);
  dav.resume();
  await pushed(clock, () => existsSync(path.join(dav.served, "late.txt")), "the late save is pushed");
  await clock.advance(60_000 + PUSH_EVERY_MS);
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(rclones(), 1, "10 minutes after it was opened, but not after its last change, it runs");

  // The storage goes away with a change unsent: 10 minutes on, the mount still runs, the change still here.
  await dav.stop();
  await fs.writeFile(path.join(dir, "unsent.txt"), "waiting");
  await clock.advance(TEN_MINUTES + PUSH_EVERY_MS);
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(rclones(), 1, "a mount with a change it couldn't send doesn't stop");
  await dav.start();
  await settle();
  assert.equal(await fs.readFile(path.join(dav.served, "unsent.txt"), "utf8"), "waiting");
});

test("closing the mounts ends once each mount's rclone has exited, so nothing of them outlives the close", { skip: toolboxSkip(["rclone"]) }, async (context) => {
  const { mounts, open, rclones } = await mounted(context);
  await open();
  assert.equal(rclones(), 1);
  // Read as the close ends, with no turn of the event loop between: an rclone still exiting is still counted.
  await mounts.closeAll();
  assert.equal(rclones(), 0);
});
