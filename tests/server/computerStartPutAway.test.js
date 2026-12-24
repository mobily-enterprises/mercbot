import assert from "node:assert/strict";
import test from "node:test";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";
import { toldPeople } from "../../packages/computer/src/server/wakeLimits.js";
import { tempFolder } from "../support/tempFolder.mjs";

// A computer whose start is under way (D-280) is put away only by stopping that start: its server stopping (D-19) stops
// it and waits for what its step under way opened, and another computer's wake never puts it to sleep to make room
// (D-88), which left its start going on a computer recorded asleep. The manager runs on stand-ins for its desktop and
// Chrome; a start's desktop comes only when the test lets it.

/** The manager on stand-ins that do nothing, `overrides` replacing any of them; `states` gets each state it records. */
const managerWith = (states, overrides) => createComputerManager({
  env: {},
  changed: (computerId, { state, error }) => states.push(`${computerId} ${state}${error ? `: ${error}` : ""}`),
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

/** Starts that log each begin and end in `told`. */
const loggedStarts = (told) => ({
  begin: async (computerId) => {
    told.push(`begin ${computerId}`);
    return { id: "1", phase: async () => {}, end: async (_error, outcome) => told.push(`end ${computerId} ${outcome}`) };
  }
});

/** Ten turns of the event loop, for what the manager started to go as far as it can without the clock. */
const settled = async () => {
  for (let round = 0; round < 10; round += 1) await new Promise(setImmediate);
};

test("a server stopping while a computer starts stops that start, ended abandoned, and waits to put away what it opened", async () => {
  const told = [];
  const states = [];
  const display = { exitCode: null, signals: [], kill: (signal) => display.signals.push(signal) };
  let desktopComes = null;
  const manager = managerWith(states, {
    starts: loggedStarts(told),
    // The start's desktop comes once the test lets it, its display running.
    startBrowser: (computer) => new Promise((resolve) => {
      desktopComes = () => {
        computer.xvfb = display;
        resolve({ cdpUrl: "ws://browser", extensionCdpUrl: "ws://inside", saved: { cookies: [], url: "" } });
      };
    }),
    libraries: async () => assert.fail("a stopped start goes no further than the step it was on")
  });
  const woken = manager.wake("7").catch((error) => error);
  await settled();
  let shut = false;
  const shutting = manager.shutdown().then(() => {
    shut = true;
  });
  await settled();
  assert.equal(shut, false, "the shutdown waits for the start's step under way");
  assert.deepEqual(told, ["begin 7", "end 7 abandoned"]);
  const refusal = await woken;
  assert.deepEqual(
    { status: refusal.statusCode, code: refusal.code, message: refusal.message },
    { status: 503, code: "computer_server_stopping", message: "This server is stopping; the computer starts again on the next one." }
  );
  desktopComes();
  await shutting;
  assert.deepEqual(display.signals, ["SIGTERM"], "the display its step started is put away");
  assert.deepEqual(states, ["7 waking", "7 asleep"], "asleep with no error, to start on the next server");
});

test("a chat deleted while its computer starts stops that start and puts away what its step opened", async (context) => {
  const states = [];
  const told = [];
  const display = { exitCode: null, signals: [], kill: (signal) => display.signals.push(signal) };
  let stepEnded = false;
  const closedAfterStep = [];
  let desktopComes = null;
  const manager = managerWith(states, {
    dataDir: await tempFolder(context, "mb-computer-removed-"),
    starts: loggedStarts(told),
    apps: {
      launchers: async () => [], command: async () => [], openNow: async () => [], openAgain: () => null,
      closed: async () => closedAfterStep.push(stepEnded)
    },
    // The start's desktop comes once the test lets it, its display running.
    startBrowser: (computer) => new Promise((resolve) => {
      desktopComes = () => {
        computer.xvfb = display;
        stepEnded = true;
        resolve({ cdpUrl: "ws://browser", extensionCdpUrl: "ws://inside", saved: { cookies: [], url: "" } });
      };
    }),
    libraries: async () => assert.fail("a stopped start goes no further than the step it was on")
  });
  const woken = manager.wake("7").catch((error) => error);
  await settled();
  const removing = manager.removed("7");
  await settled();
  assert.equal((await woken).message, "Its chat was deleted.");
  desktopComes();
  await removing;
  assert.deepEqual(display.signals, ["SIGTERM"], "the display its step started is put away");
  assert.equal(closedAfterStep.at(-1), true, "put away once its step had ended");
  assert.deepEqual(told, ["begin 7", "end 7 abandoned"]);
  await manager.shutdown();
});

test("a computer still starting isn't put to sleep to make room for another, which waits for its place", async (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1_000_000 });
  const states = [];
  const events = [];
  const starts = [];
  const manager = managerWith(states, {
    env: { MERCBOT_MAX_COMPUTERS: "1" },
    noted: (event) => events.push(event),
    // Every start's desktop takes its time: computer 1's is still coming a minute on, as a cold start's may.
    startBrowser: (computer) => new Promise((_resolve, reject) => starts.push({ computerId: computer.computerId, reject }))
  });
  const first = manager.wake("1").catch((error) => error);
  await settled();
  context.mock.timers.tick(61_000);
  const second = manager.wake("2").catch((error) => error);
  for (let waited = 0; waited < 30_000; waited += 2_000) {
    context.mock.timers.tick(2_000);
    await settled();
  }
  assert.equal(manager.status("1").state, "waking", "still starting half a minute later");
  assert.deepEqual([events, starts.map((start) => start.computerId)], [[], ["1"]], "nothing put to sleep, and computer 2 waits");

  // Computer 1's start fails: its place is free, and computer 2 starts in it.
  starts[0].reject(toldPeople("The computer's desktop didn't start."));
  await first;
  context.mock.timers.tick(2_000);
  await settled();
  assert.deepEqual(starts.map((start) => start.computerId), ["1", "2"]);
  starts[1].reject(toldPeople("The computer's desktop didn't start."));
  await second;
  assert.deepEqual(states, [
    "1 waking", "2 waking", "1 asleep: The computer's desktop didn't start.", "2 asleep: The computer's desktop didn't start."
  ]);
  await manager.shutdown();
});
