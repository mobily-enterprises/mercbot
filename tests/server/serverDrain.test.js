import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { drainer } from "../../server.js";
import { serveComputers } from "../../packages/computer/src/server/ComputerFeature.js";
import { moduleClock } from "../support/moduleClock.mjs";

// How Mercbot's server stops on SIGTERM or SIGINT (server.js serve, D-19): it drains, and gives up after 25 seconds,
// inside the usual 30 a platform allows. The drain's wait runs on a clock the test moves; the process's exit and its
// error output are watched, never taken. As Fastify closes, the bots hand their turns over before the computers they
// use are put away (serveComputers).

/** An app as Fastify's: its log, and a close that settles when `closed` does. */
function appClosing(closed) {
  const logged = [];
  return { logged, app: { log: { info: (fields, message) => logged.push([fields, message]) }, close: () => closed } };
}

/** process.exit and console.error watched for this test, and setTimeout on a clock it moves. */
function watched(context) {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const exits = context.mock.method(process, "exit", () => {});
  const errors = context.mock.method(console, "error", () => {});
  return {
    exits: () => exits.mock.calls.map((call) => call.arguments[0]),
    errors: () => errors.mock.calls.map((call) => call.arguments)
  };
}

test("a drain whose close never ends gives up after 25 seconds, saying so, with exit status 1", async (context) => {
  const seen = watched(context);
  const { app, logged } = appClosing(new Promise(() => {}));
  void drainer(app)("SIGTERM");
  assert.deepEqual(logged, [[{ signal: "SIGTERM" }, "Draining before shutdown."]]);
  context.mock.timers.tick(24_999);
  assert.deepEqual(seen.exits(), [], "still draining a moment before 25 seconds");
  context.mock.timers.tick(1);
  assert.deepEqual(seen.errors(), [["Shutdown took too long; exiting."]]);
  assert.deepEqual(seen.exits(), [1]);
});

test("a drain whose close fails says why, with exit status 1", async (context) => {
  const seen = watched(context);
  const failure = new Error("A bot's browser couldn't be saved.");
  const { app } = appClosing(Promise.reject(failure));
  await drainer(app)("SIGINT");
  assert.deepEqual(seen.errors(), [["Shutdown failed:", failure]]);
  assert.deepEqual(seen.exits(), [1]);
});

test("a second signal while the server drains changes nothing", async (context) => {
  const seen = watched(context);
  const { app, logged } = appClosing(Promise.resolve());
  const drain = drainer(app);
  await Promise.all([drain("SIGTERM"), drain("SIGINT")]);
  assert.deepEqual(logged, [[{ signal: "SIGTERM" }, "Draining before shutdown."]]);
  assert.deepEqual(seen.exits(), [0]);
});

test("a stopping server hands its bots' turns over before it puts its computers away", async () => {
  const app = Fastify();
  const order = [];
  // The computers at their edge: their browsers' bridge, and putting every computer here away.
  const computers = {
    attachBrowserBridge: () => () => order.push("browsers' bridge closed"),
    shutdown: async () => {
      order.push("computers put away");
    }
  };
  const { beforePutAway } = serveComputers(app, computers, new Set());
  // The bots' feature is set up after the computers' (it requires them), so a preClose hook of its own runs after theirs.
  app.addHook("preClose", async () => {
    order.push("the bots' own hook");
  });
  beforePutAway(async () => {
    await new Promise((resolve) => setImmediate(resolve));
    order.push("turns handed over");
  });
  await app.ready();
  await app.close();
  assert.deepEqual(order, ["turns handed over", "computers put away", "browsers' bridge closed", "the bots' own hook"]);
});

test("work still going 15 seconds into the stop no longer holds the computers: they're put away in the 10 seconds left", async (context) => {
  const app = Fastify();
  const clock = moduleClock(context, "computer/src/server/ComputerFeature.js");
  const putAway = [];
  serveComputers(app, { attachBrowserBridge: () => () => {}, shutdown: async () => putAway.push(clock.now()) }, new Set())
    .beforePutAway(() => new Promise(() => {}));
  await app.ready();
  const closing = app.close();
  const [waiting] = await clock.passTimeout(14_999);
  assert.equal(Boolean(waiting), true, "still waiting a moment before 15 seconds");
  assert.deepEqual(putAway, []);
  await clock.advance(1);
  await closing;
  assert.deepEqual(putAway, [15_000]);
});
