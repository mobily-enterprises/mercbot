import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";
import { program } from "../../packages/computer/src/server/desktop.js";
import { testServerEnv } from "../support/testEnv.mjs";

// D-19, found 30 Nov with real gVisor: the desktop's sandbox shows Chrome the profile folder it was given as the sandbox
// started. A wake that put the saved browser in place after that (the newest saved profile unpacked in place of the
// folder, on a server that didn't have it yet: a new computers machine after a Deploy, or another server) left Chrome a
// folder already deleted, which it can't write ("Failed to create /profile/SingletonLock: No such file or directory"):
// Chrome stopped at once, and only the wake's second try, which found the profile in place, started it. The saved
// browser is put in place first. A real Xvfb starts the display, as a wake does; the sandbox is a stand-in.
const XVFB = process.env.MERCBOT_XVFB || program(process.env, "Xvfb");

test("a wake puts the saved browser in place before the sandbox that shows it to Chrome starts", { skip: XVFB ? false : "Xvfb isn't installed" }, async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "mb-restore-first-"));
  context.after(() => rm(dataDir, { recursive: true, force: true }));
  const done = [];
  const manager = createComputerManager({
    env: { ...testServerEnv(), MERCBOT_XVFB: XVFB },
    dataDir,
    changed: () => {},
    store: async () => "",
    state: {
      restore: async () => {
        done.push("saved browser put in place");
        return { cookies: [], url: "", apps: [] };
      },
      save: async () => {}
    },
    apps: { launchers: async () => [], closed: async () => {}, command: async () => [], openNow: async () => [], openAgain: () => null },
    browser: async () => {
      done.push("sandbox started");
      throw new Error("A stand-in for the sandbox.");
    },
    cdp: { route: () => ({ browserUrl: async () => "", close: () => {} }) },
    coding: { stop: async () => {}, running: () => false },
    withTime: (_computerId, start) => start(),
    noted: () => {}
  });
  context.after(() => manager.shutdown());

  await assert.rejects(manager.wake("9"), { message: "A stand-in for the sandbox." });

  assert.deepEqual(done, ["saved browser put in place", "sandbox started"]);
});
