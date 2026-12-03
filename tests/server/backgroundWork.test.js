import assert from "node:assert/strict";
import test from "node:test";
import { createBackgroundWork } from "../../packages/bots/src/server/backgroundWork.js";

// Work that carries on after a request returns (D-19): nobody waits on it, so its failure is said in the server's log,
// never dropped silently.

test("background work that fails is logged, never dropped silently, and the drain still ends", async (context) => {
  const logged = [];
  context.mock.method(console, "warn", (...args) => logged.push(args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(" ")));
  const background = createBackgroundWork();
  background.add(Promise.reject(new Error("the chat's row was locked too long")));
  background.add(Promise.resolve("done"));
  await background.drain(1000);
  assert.deepEqual(logged, ["Background work failed, and nobody waits on it: the chat's row was locked too long"]);
});
