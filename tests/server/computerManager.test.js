import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { chmod, mkdir, open, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";
import { tempFolder } from "../support/tempFolder.mjs";

/** The computer manager on stand-ins that do nothing, `overrides` replacing any of them. */
const managerWith = (overrides) => createComputerManager({
  env: {},
  changed: () => {},
  store: async () => "",
  state: { save: async () => {} },
  apps: { launchers: async () => [], closed: async () => {}, command: async () => [], openNow: async () => [], openAgain: () => null },
  browser: async () => null,
  cdp: { route: () => ({ browserUrl: async () => "", close: () => {} }) },
  coding: { stop: async () => {}, running: () => false },
  withTime: (_computerId, start) => start(),
  noted: () => {},
  ...overrides
});
/** Ten turns of the event loop, for what the manager started to go as far as it can without the clock. */
const settled = async () => {
  for (let round = 0; round < 10; round += 1) await new Promise(setImmediate);
};

// D-19: a stopping server has put its computers away, and a bot's turn still running there starts none again, as
// nothing would put it away.
test("once its server is stopping, no computer starts there again", async () => {
  const started = [];
  const manager = managerWith({
    startBrowser: async (computer) => {
      started.push(computer.computerId);
      throw new Error("A stand-in for the desktop and Chrome.");
    }
  });
  await manager.shutdown();
  await assert.rejects(manager.wake("7"), { statusCode: 503, code: "computer_server_stopping" });
  assert.deepEqual(started, []);
});

/** A tab as Puppeteer gives one, doing nothing (tests/server/computerHold.test.js has the same). */
function standInTab() {
  const target = { opener: () => null };
  const session = {
    on: () => {},
    send: async (method) => (method === "Page.getFrameTree" ? { frameTree: { frame: { id: "main", url: "" } } } : {})
  };
  return {
    url: () => "about:blank",
    on: () => {},
    once: () => {},
    mainFrame: () => ({}),
    title: async () => "",
    exposeFunction: async () => {},
    evaluateOnNewDocument: async () => {},
    evaluate: async () => {},
    target: () => target,
    createCDPSession: async () => session,
    bringToFront: async () => {},
    close: async () => {},
    isClosed: () => false
  };
}

/** Stagehand and Puppeteer stand-ins, on which a computer whose desktop started is awake. */
const standInLibraries = async () => ({
  localBrowser: { connect: async () => ({ close: async () => {} }) },
  Stagehand: { create: async () => ({ close: async () => {} }) },
  puppeteer: {
    connect: async () => {
      const tab = standInTab();
      const cdp = { send: async () => ({ cookies: [] }) };
      return { pages: async () => [tab], newPage: async () => tab, on: () => {}, target: () => ({ createCDPSession: async () => cdp }), close: async () => {}, disconnect: () => {} };
    }
  }
});

// D-88: with every place taken, a wake puts the least recently used computer that isn't busy to sleep and says so;
// when every computer here stays busy for 90 seconds, the wake is refused and says that too. The clock is a test's own.
// Computer 1 starts on stand-ins and is awake; every other computer's startBrowser never finishes, which holds it in
// "waking": that takes a place as an awake one does, and a computer still starting is busy (D-280).
test("a computer put to sleep to make room, and one refused because every computer stayed busy, are told", async (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1_000_000 });
  const events = [];
  const starts = [];
  const manager = managerWith({
    env: { MERCBOT_MAX_COMPUTERS: "1" },
    // Computer 2 is in the middle of a coding run, so it's busy for as long as it's awake.
    coding: { stop: async () => {}, running: (computer) => computer.computerId === "2" },
    noted: (event) => events.push(event),
    startBrowser: (computer) => (computer.computerId === "1"
      ? Promise.resolve({ cdpUrl: "ws://browser", extensionCdpUrl: "ws://inside", saved: { cookies: [], url: "" } })
      : new Promise((_resolve, reject) => starts.push(reject))),
    libraries: standInLibraries
  });
  const woken = (computerId) => manager.wake(computerId).catch((error) => error);

  // Computer 1 takes the only place; a minute on it isn't busy, so computer 2's wake puts it to sleep.
  const first = woken("1");
  await settled();
  assert.equal(manager.status("1").state, "awake");
  context.mock.timers.tick(61_000);
  const second = woken("2");
  await settled();
  assert.equal(manager.status("1").state, "asleep");
  assert.deepEqual(events, [{ kind: "made_room", computerId: "1" }]);

  // Computer 3 waits for a place that never comes free, and after 90 seconds it is refused.
  const third = woken("3");
  for (let waited = 0; waited <= 92_000; waited += 2_000) {
    context.mock.timers.tick(2_000);
    await settled();
  }
  assert.match((await third).message, /All 1 computers are in use right now/u);
  assert.deepEqual(events, [{ kind: "made_room", computerId: "1" }, { kind: "refused", computerId: "3", code: "computer_all_busy" }]);

  for (const reject of starts) reject(new Error("A stand-in for the desktop and Chrome."));
  await Promise.all([first, second]);
  await manager.shutdown();
});

/**
 * `wake`'s outcome, the test's clock moved a second at a time until it ends: never a set amount, as a step's real work
 * (clearing a folder) may finish only after the clock has passed it, under a loaded machine. The wake's own limit ends it.
 */
const outcomeOf = async (context, wake) => {
  let done = false;
  const ended = wake.catch((error) => error).finally(() => {
    done = true;
  });
  for (let second = 0; !done && second < 1000; second += 1) {
    context.mock.timers.tick(1000);
    await settled();
  }
  assert.ok(done, "the wake ended within its limit");
  return ended;
};

// A wake ends, started or failed, inside the 3 minutes the server that asked waits (the person, 28 Nov: a wake after a
// server restart never answered, its control extension never starting). One whose extension never answers is tried once
// more on a fresh desktop, Chrome's service-worker registrations cleared first, then fails with why.
test("a wake whose control extension never answers is tried once more on a fresh desktop, then fails with why", async (context) => {
  const profile = await tempFolder(context, "mb-wake-");
  await mkdir(path.join(profile, "Default", "Service Worker", "Database"), { recursive: true });
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const starts = [];
  const warned = context.mock.method(console, "warn", () => {});
  const manager = managerWith({
    startBrowser: async (computer) => {
      starts.push(existsSync(path.join(profile, "Default", "Service Worker")));
      computer.profile = profile;
      return { cdpUrl: "ws://browser", extensionCdpUrl: "ws://inside", saved: { cookies: [], url: "" } };
    },
    libraries: async () => ({ localBrowser: { connect: () => new Promise(() => {}) }, Stagehand: {}, puppeteer: {} })
  });
  const failure = await outcomeOf(context, manager.wake("5"));
  assert.equal(failure.message, "The bot's browser didn't answer (its control extension).");
  assert.deepEqual(starts, [true, false], "a second desktop, its service-worker registrations cleared first");
  assert.deepEqual([manager.status("5").state, manager.status("5").error], ["asleep", "The bot's browser didn't answer (its control extension)."]);
  assert.match(warned.mock.calls[0].arguments[0], /Computer 5 didn't start .*trying once more on a fresh desktop/u);
  await manager.shutdown();
});

test("a wake that stops before its browser could close keeps the last saved browser rather than a half-written one", async (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const saved = [];
  context.mock.method(console, "warn", () => {});
  let tries = 0;
  const manager = managerWith({
    state: { save: async (computerId) => saved.push(computerId) },
    startBrowser: async (computer) => {
      tries += 1;
      if (tries > 1) throw new Error("A stand-in for a desktop that can't start.");
      // A Chrome that never exits.
      computer.chromeProcess = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
      computer.profile = "/profile";
      return { cdpUrl: "ws://browser", extensionCdpUrl: "ws://inside", saved: { cookies: [], url: "" } };
    },
    libraries: async () => ({
      localBrowser: { connect: async () => ({ close: async () => {} }) },
      Stagehand: { create: () => new Promise(() => {}) },
      puppeteer: {}
    })
  });
  assert.equal((await outcomeOf(context, manager.wake("6"))).message, "A stand-in for a desktop that can't start.");
  assert.equal(tries, 2, "Stagehand that never answered was tried once more");
  assert.deepEqual(saved, [], "the browser that didn't close isn't saved");
  await manager.shutdown();
});

// A wake refused because every computer here stayed busy is a refusal the person reads (D-88), with its own status and
// code, never an unknown error the route answers "Internal server error." with.
test("a wake refused because every computer here stayed busy is a 503 refusal with its own code", async (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1_000_000 });
  const starts = [];
  const manager = managerWith({
    env: { MERCBOT_MAX_COMPUTERS: "1" },
    // Computer 1 is in the middle of a coding run, so it stays busy.
    coding: { stop: async () => {}, running: (computer) => computer.computerId === "1" },
    startBrowser: () => new Promise((_resolve, reject) => starts.push(reject))
  });
  const first = manager.wake("1").catch((error) => error);
  await settled();
  const refused = await outcomeOf(context, manager.wake("2"));
  assert.deepEqual(
    { status: refused.statusCode, code: refused.code, message: refused.message },
    { status: 503, code: "computer_all_busy", message: "All 1 computers are in use right now. Try again in a moment." }
  );
  for (const reject of starts) reject(new Error("A stand-in for the desktop and Chrome."));
  await first;
  await manager.shutdown();
});

// A wake starts the computer's display (Xvfb) while its saved browser is put back (D-19): neither needs the other, so
// the person waits for the longer of the two, not both. The display here is a stand-in that ends (as a display that
// failed) the moment the restore begins, told through a pipe: a display waited on before the restore would wait on the
// pipe, and start, after 10 s.
test("a wake starts the computer's display while its saved browser is put back, not after", async (context) => {
  const dir = await tempFolder(context, "mb-wake-together-");
  const restoring = path.join(dir, "restoring");
  assert.equal(spawnSync("mkfifo", [restoring]).status, 0);
  // Held open here, so the restore's line waits in the pipe for the display, whichever of them comes first.
  const pipe = await open(restoring, "r+");
  context.after(() => pipe.close());
  const display = path.join(dir, "xvfb.sh");
  await writeFile(display, `#!/usr/bin/env bash\nread -r -t 10 _ < '${restoring}' && exit 1\nexit 0\n`);
  await chmod(display, 0o755);
  const restored = [];
  const warned = context.mock.method(console, "warn", () => {});
  const manager = managerWith({
    env: { MERCBOT_XVFB: display },
    dataDir: dir,
    state: {
      save: async () => {},
      restore: async (computerId) => {
        restored.push(computerId);
        await pipe.write("restoring\n");
        return { cookies: [], url: "" };
      }
    }
  });
  const failure = await manager.wake("9").catch((error) => error);
  assert.equal(failure.message, "The computer's desktop didn't start.");
  assert.deepEqual(restored, ["9"], "the saved browser was being put back while the display started");
  assert.match(warned.mock.calls.map((call) => call.arguments[0]).join("\n"), /Xvfb exited with code 1/u, "the display saw the restore begin");
  await manager.shutdown();
});

// D-19: a deleted chat's computer leaves nothing on any server's disk. Every server is asked (computers.js chatsRemoved,
// a notice to every server), and each removes its own copy of the chat's browser profile, sign-ins and all, and its
// desktop: the server running it now, and one that ran it before and kept its copy.
test("a deleted chat's computer leaves no browser profile or desktop on this server's disk, its sign-ins with them", async (context) => {
  const dir = await tempFolder(context, "mb-removed-");
  const manager = managerWith({ dataDir: dir });
  for (const folder of ["chat-7", "desktop-7", "chat-8"]) {
    await mkdir(path.join(dir, "computers", folder, "Default"), { recursive: true });
    await writeFile(path.join(dir, "computers", folder, "Default", "Cookies"), "a site's sign-in");
  }
  await manager.removed("7");
  assert.deepEqual(await readdir(path.join(dir, "computers")), ["chat-8"], "another chat's profile stays");
  assert.equal(manager.status("7").state, "asleep");
  await manager.shutdown();
});
