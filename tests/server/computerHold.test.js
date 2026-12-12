import assert from "node:assert/strict";
import test from "node:test";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";

// D-153: a computer held for a hand-over (D-14) stays awake for the person for an hour at most, whatever else wants its
// place; five minutes before the hour ends its bot is told once, and the computer stays awake while that turn runs.
// Each computer here starts on stand-ins for its desktop, Chrome, Stagehand and Puppeteer, and the hour passes on the
// test's own clock, half a minute at a time, as the manager's idle timer counts it.

/** A tab as Puppeteer gives one, doing nothing. */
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

const libraries = async () => ({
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

/** A manager whose computers start at once, on the test's clock from `context`; `holdEnding` as the bots would answer. */
function managerOn(context, { holdEnding = async () => true, ...overrides } = {}) {
  context.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1_000_000 });
  const started = Date.now();
  const events = [];
  const manager = createComputerManager({
    env: {},
    changed: () => {},
    store: async () => "",
    state: { save: async () => {} },
    apps: { launchers: async () => [], closed: async () => {}, command: async () => [], openNow: async () => [], openAgain: () => null },
    browser: async () => null,
    cdp: { route: () => ({ browserUrl: async () => "", close: () => {} }) },
    coding: { stop: async () => {}, running: () => false },
    withTime: (_computerId, start) => start(),
    noted: (event) => events.push(event),
    startBrowser: async () => ({ cdpUrl: "ws://browser", extensionCdpUrl: "ws://inside", saved: { cookies: [], url: "" } }),
    libraries,
    holdEnding,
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
  return { manager, events, at, settled, state };
}

test("a held computer isn't put to sleep at half an hour with nobody using it, and is once its hour is up", async (context) => {
  const { manager, at, state } = managerOn(context);
  await manager.wake("1");
  manager.hold("1", true);
  await at(30);
  assert.equal(state("1"), "awake", "held past five idle minutes");
  await at(59.5);
  assert.equal(state("1"), "awake", "still held");
  await at(60.5);
  assert.equal(state("1"), "asleep", "the hold ended by itself, and it had been idle all along");
});

test("a held computer's bot is told once, five minutes before the hold's hour ends", async (context) => {
  const told = [];
  const { manager, at } = managerOn(context, { holdEnding: async (computerId) => told.push(computerId) });
  await manager.wake("1");
  manager.hold("1", true);
  await at(54.5);
  assert.deepEqual(told, [], "not before the last five minutes");
  await at(55.5);
  assert.deepEqual(told, ["1"]);
  await at(70);
  assert.deepEqual(told, ["1"], "once per hold");
});

test("a held computer doesn't sleep while its bot's warning turn runs, and sleeps once it has ended with the hour up", async (context) => {
  let endTurn = null;
  const { manager, at, settled, state } = managerOn(context, {
    holdEnding: () => new Promise((resolve) => {
      endTurn = resolve;
    })
  });
  await manager.wake("1");
  manager.hold("1", true);
  await at(56);
  assert.equal(typeof endTurn, "function", "the warning turn started");
  await at(75);
  assert.equal(state("1"), "awake", "the hour is up, but its bot's turn is still running");
  endTurn(true);
  await settled();
  await at(75.5);
  assert.equal(state("1"), "asleep");
});

test("a hand-over answered before the hour gives its bot no warning turn, and its computer sleeps when idle again", async (context) => {
  const told = [];
  const { manager, at, state } = managerOn(context, { holdEnding: async (computerId) => told.push(computerId) });
  await manager.wake("1");
  await manager.wake("2");
  manager.hold("1", true);
  manager.hold("2", true);
  await at(20);
  // The person answers computer 1's hand-over.
  manager.hold("1", false);
  await at(24.5);
  assert.equal(state("1"), "awake", "idle for less than five minutes since");
  await at(25.5);
  assert.equal(state("1"), "asleep", "back to the five idle minutes");
  await at(56);
  assert.deepEqual(told, ["2"], "only the bot whose hand-over still waits is told");
});

test("another bot's wake doesn't put a held computer to sleep within its hour, and does once the hour is up", async (context) => {
  const { manager, events, at, state } = managerOn(context, { env: { MERCBOT_MAX_COMPUTERS: "1" } });
  await manager.wake("1");
  manager.hold("1", true);
  await at(30);
  const refused = manager.wake("2").catch((error) => error);
  await at(33);
  assert.match((await refused).message, /All 1 computers are in use right now/u);
  assert.equal(state("1"), "awake");
  // Its bot uses it once more near the end, so once the hold is over it's neither held nor idle for five minutes yet.
  await at(57);
  await manager.wake("1");
  await at(61);
  assert.equal(state("1"), "awake");
  const third = manager.wake("3").catch((error) => error);
  await at(64);
  const outcome = await third;
  assert.ok(!(outcome instanceof Error), outcome?.message);
  assert.deepEqual([state("1"), state("3")], ["asleep", "awake"]);
  assert.deepEqual(events, [
    { kind: "refused", computerId: "2", code: "computer_all_busy" },
    { kind: "made_room", computerId: "1" }
  ]);
});
