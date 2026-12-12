import assert from "node:assert/strict";
import test from "node:test";
import { drainer } from "../../server.js";

// How Mercbot's server stops on SIGTERM or SIGINT (server.js serve, D-19): it drains, and gives up after 25 seconds,
// inside the usual 30 a platform allows. The drain's wait runs on a clock the test moves; the process's exit and its
// error output are watched, never taken.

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
