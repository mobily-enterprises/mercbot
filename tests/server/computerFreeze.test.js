import assert from "node:assert/strict";
import test from "node:test";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";
import { tempFolder } from "../support/tempFolder.mjs";

// D-199: an awake computer nobody uses is frozen, its sandbox stopped where it is and using no CPU, once its bot hasn't
// acted for a minute and nobody watches its screen; anything that uses it thaws it first. Each computer here starts on
// stand-ins for its desktop, sandbox, Chrome, Stagehand and Puppeteer, which write what's done to them in `log`, and the
// minutes pass on the test's own clock, half a minute at a time, as the manager's timers count them.

/** A tab as Puppeteer gives one, its page drawn, doing nothing but taking screenshots. */
function standInTab(log) {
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
    // Asked whether its page has drawn (pagePicture.js), it has.
    evaluate: async () => true,
    target: () => target,
    createCDPSession: async () => session,
    bringToFront: async () => {},
    screenshot: async () => {
      log.push("screenshot");
      return Buffer.from("jpeg");
    },
    close: async () => {},
    isClosed: () => false
  };
}

/** A manager whose computers start at once on stand-ins, on the test's clock from `context`; `freezer` as the sandbox does. */
function managerOn(context, { freezer = null, snapshot = null, ...overrides } = {}) {
  context.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1_000_000 });
  const started = Date.now();
  const log = [];
  const wakes = [];
  const libraries = async () => ({
    localBrowser: { connect: async () => ({ close: async () => {} }) },
    Stagehand: { create: async () => ({ close: async () => {} }) },
    puppeteer: {
      connect: async () => {
        const tab = standInTab(log);
        const cdp = { send: async () => ({ cookies: [] }) };
        return { pages: async () => [tab], newPage: async () => tab, on: () => {}, target: () => ({ createCDPSession: async () => cdp }), close: async () => {}, disconnect: () => {} };
      }
    }
  });
  const manager = createComputerManager({
    env: {},
    changed: () => {},
    store: async () => "shot",
    state: {
      save: async () => log.push("save"),
      forget: async () => log.push("forget"),
      snapshot: snapshot || (async () => {
        log.push("snapshot");
        return "held";
      })
    },
    apps: { launchers: async () => [], closed: async () => {}, command: async () => [], openNow: async () => [], openAgain: () => null },
    browser: async () => null,
    cdp: { route: () => ({ browserUrl: async () => "", close: () => {} }) },
    coding: { stop: async () => {}, running: (computer) => Boolean(computer.codingNow) },
    withTime: (_computerId, start) => start(),
    noted: () => {},
    startBrowser: async (computer) => {
      wakes.push(computer.computerId);
      Object.assign(computer, { profile: "/profile", vncSocket: "/screen.sock" });
      return {
        cdpUrl: "ws://browser",
        extensionCdpUrl: "ws://inside",
        saved: { cookies: [], url: "" },
        freezer: freezer || { freeze: async () => log.push("freeze"), thaw: async () => log.push("thaw") }
      };
    },
    libraries,
    ...overrides
  });
  context.after(() => manager.shutdown());
  const settled = async () => {
    for (let round = 0; round < 10; round += 1) await new Promise(setImmediate);
  };
  /** The clock moved on, half a minute at a time, to `minutes` after the test started. */
  async function at(minutes) {
    while (Date.now() < started + minutes * 60_000) {
      context.mock.timers.tick(30_000);
      await settled();
    }
  }
  const state = (computerId) => manager.status(computerId).state;
  return { manager, log, wakes, at, settled, state };
}

const count = (log, what) => log.filter((entry) => entry === what).length;

test("an awake computer nobody uses is frozen once its bot hasn't acted for a minute, its browser snapshotted just before", async (context) => {
  const { manager, log, at } = managerOn(context);
  await manager.wake("1");
  await at(0.5);
  assert.equal(count(log, "freeze"), 0, "used half a minute ago");
  await at(1);
  assert.deepEqual(log.slice(-2), ["snapshot", "freeze"], "what's saved is what's frozen");
});

test("a frozen computer's browser isn't snapshotted again, as nothing in it can change, and is once it's thawed", async (context) => {
  const { manager, log, at } = managerOn(context);
  await manager.wake("1");
  await at(1);
  const snapshots = count(log, "snapshot");
  await at(4.5);
  assert.equal(count(log, "snapshot"), snapshots, "none while frozen");
  await manager.screenshot("1");
  await at(5);
  assert.equal(count(log, "snapshot"), snapshots + 1, "the 30-second snapshot again once thawed");
});

test("a bot's call thaws a frozen computer before it runs", async (context) => {
  const { manager, log, at } = managerOn(context);
  await manager.wake("1");
  await at(1);
  await manager.screenshot("1");
  // Its picture is two captures: one checked for a blank page, then the one kept (pagePicture.js).
  assert.deepEqual(log.slice(-4), ["freeze", "thaw", "screenshot", "screenshot"]);
});

test("opening a frozen computer's live screen thaws it, and it isn't frozen while someone watches", async (context) => {
  const { manager, log, at, state } = managerOn(context);
  await manager.wake("1");
  await at(1);
  const screen = await manager.screen("1");
  assert.equal(screen.socketPath, "/screen.sock");
  assert.deepEqual(log.slice(-2), ["freeze", "thaw"], "thawed before the screen is given");
  screen.opened();
  await at(10);
  assert.equal(count(log, "freeze"), 1, "not frozen again while watched");
  assert.equal(state("1"), "awake");
  screen.closed();
  await at(10.5);
  assert.equal(count(log, "freeze"), 1, "the screen closed half a minute ago");
  await at(11);
  assert.equal(count(log, "freeze"), 2, "frozen a minute after the screen closed");
});

test("a frozen computer still goes to sleep after five idle minutes, thawed first so its browser closes and is saved", async (context) => {
  const { manager, log, at, state } = managerOn(context);
  await manager.wake("1");
  await at(4.5);
  assert.equal(state("1"), "awake");
  assert.equal(log.at(-1), "freeze");
  await at(5.5);
  assert.equal(state("1"), "asleep");
  assert.deepEqual(log.slice(-2), ["thaw", "save"]);
});

test("a computer held for a hand-over isn't frozen, and holding a frozen one thaws it", async (context) => {
  const { manager, log, at, settled } = managerOn(context);
  await manager.wake("1");
  await manager.wake("2");
  manager.hold("1", true);
  await at(2);
  assert.equal(count(log, "freeze"), 1, "only computer 2 is frozen");
  manager.hold("2", true);
  await settled();
  assert.equal(count(log, "thaw"), 1);
  await at(30);
  assert.equal(count(log, "freeze"), 1, "neither frozen while held");
});

test("a computer isn't frozen while a sign-in the person asked for is open on it, and is once it ends", async (context) => {
  const { manager, log, at } = managerOn(context);
  const computer = await manager.wake("1");
  computer.chain.start(computer.page, "https://example.com/sign-in");
  await at(2);
  assert.equal(count(log, "freeze"), 0, "its pages may be waiting on the person by themselves");
  await manager.endSignIn("1");
  await at(2.5);
  assert.equal(count(log, "freeze"), 1);
});

test("a computer isn't frozen while a coding run runs on it", async (context) => {
  const { manager, log, at } = managerOn(context);
  const computer = await manager.wake("1");
  computer.codingNow = true;
  await at(4);
  assert.equal(count(log, "freeze"), 0);
  computer.codingNow = false;
  await at(4.5);
  assert.equal(count(log, "freeze"), 1);
});

test("a call that comes while a computer is being frozen keeps it from being frozen", async (context) => {
  let snapshotDone = null;
  const { manager, log, at, settled } = managerOn(context, {
    snapshot: () => new Promise((resolve) => {
      snapshotDone = () => resolve("held");
    })
  });
  await manager.wake("1");
  await at(1);
  assert.equal(typeof snapshotDone, "function", "its last snapshot before freezing is under way");
  const shot = manager.screenshot("1");
  snapshotDone();
  await settled();
  await shot;
  assert.equal(count(log, "freeze"), 0);
  assert.equal(count(log, "thaw"), 0, "never frozen, so never thawed");
  assert.equal(log.at(-1), "screenshot");
});

test("a computer whose sandbox can't be thawed is put to sleep, and the call that wanted it wakes it afresh", async (context) => {
  const failing = { freeze: async () => {}, thaw: async () => Promise.reject(new Error("runsc: cannot resume")) };
  const { manager, wakes, at, state } = managerOn(context, { freezer: failing });
  context.mock.method(console, "warn", () => {});
  await manager.wake("1");
  await at(1);
  await manager.wake("1");
  assert.deepEqual(wakes, ["1", "1"], "started again");
  assert.equal(state("1"), "awake");
});

test("a computer whose sandbox can't be frozen stays awake as it was, and isn't tried again until its next wake", async (context) => {
  const tries = [];
  const failing = { freeze: async () => tries.push("freeze") && Promise.reject(new Error("runsc: cannot pause")), thaw: async () => {} };
  const { manager, at, state } = managerOn(context, { freezer: failing });
  context.mock.method(console, "warn", () => {});
  await manager.wake("1");
  await at(4.5);
  assert.deepEqual(tries, ["freeze"]);
  assert.equal(state("1"), "awake");
  await at(5.5);
  assert.equal(state("1"), "asleep", "asleep after five idle minutes, as any computer");
  await manager.wake("1");
  await at(6.5);
  assert.deepEqual(tries, ["freeze", "freeze"], "tried again a minute after its next wake");
});

test("a chat's computer (D-197), by its chat's id, is frozen like any other; a take-over's wake and Settings → Reset each thaw it first", async (context) => {
  const dataDir = await tempFolder(context, "mercbot-freeze-");
  const { manager, log, at, state } = managerOn(context, { dataDir });
  const chatId = "42";
  await manager.wake(chatId);
  await at(1);
  assert.equal(log.at(-1), "freeze");
  await manager.wake(chatId);
  assert.deepEqual(log.slice(-2), ["freeze", "thaw"], "a take-over wakes it, which thaws it");
  await at(2);
  assert.equal(log.at(-1), "freeze", "frozen again a minute later");
  await manager.reset(chatId);
  assert.equal(state(chatId), "asleep");
  assert.deepEqual(log.slice(-3), ["thaw", "save", "forget"], "thawed, so its browser closes and is saved, before it's forgotten");
});
