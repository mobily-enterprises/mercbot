import assert from "node:assert/strict";
import test from "node:test";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";

// D-280 on the computer manager, its desktop and Chrome stand-ins: a start is claimed before anything changes, and a
// person's Retry stops the start under way and starts the computer again.

/** The manager on stand-ins that do nothing, `overrides` replacing any of them; `states` gets each state it records. */
const managerWith = (states, overrides) => createComputerManager({
  env: {},
  changed: (computerId, { state, error }) => states.push(`${state}${error ? `: ${error}` : ""}`),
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

/** Starts that log each begin, phase and end in `told`; `refuse` says another start is under way. */
const loggedStarts = (told, { refuse = false } = {}) => ({
  begin: async (computerId, { cold }) => {
    told.push(`begin ${cold ? "cold" : "warm"}`);
    if (refuse) return null;
    return { id: "1", phase: async (phase) => told.push(`phase ${phase}`), end: async (error, outcome) => told.push(`end ${outcome}`) };
  }
});
const settled = async () => {
  for (let round = 0; round < 10; round += 1) await new Promise(setImmediate);
};

test("a wake while another server's start of the computer is under way is refused before anything changes here", async () => {
  const told = [];
  const states = [];
  const opened = [];
  const manager = managerWith(states, {
    starts: loggedStarts(told, { refuse: true }),
    startBrowser: async (computer) => opened.push(computer.computerId)
  });
  await assert.rejects(manager.wake("7"), { statusCode: 409, code: "computer_starting", message: "This chat's computer is already starting." });
  assert.deepEqual([told, states, opened, manager.status("7").state], [["begin cold"], [], [], "asleep"]);
  await manager.shutdown();
});

test("a Retry stops the start under way, which ends retried with no error shown, and starts the computer again", async () => {
  const told = [];
  const states = [];
  const held = [];
  const manager = managerWith(states, {
    starts: loggedStarts(told),
    // The first start's desktop never comes; the second's fails at once, saying so.
    startBrowser: () => (held.length ? Promise.reject(new Error("The computer's desktop didn't start.")) : new Promise((_resolve, reject) => held.push(reject)))
  });
  const first = manager.wake("7").catch((error) => error.message);
  await settled();
  await assert.rejects(manager.restart("7"), { message: "The computer's desktop didn't start." });
  assert.equal(await first, "A Retry started the computer again.");
  assert.deepEqual(told, ["begin cold", "end retried", "begin cold", "end failed"]);
  assert.deepEqual(states, ["waking", "asleep", "waking", "asleep: The computer's desktop didn't start."]);
  held[0](new Error("The stopped start's desktop, given up."));
  await settled();
  await manager.shutdown();
});
