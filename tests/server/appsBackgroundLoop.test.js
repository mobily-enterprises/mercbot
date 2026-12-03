import assert from "node:assert/strict";
import test from "node:test";
import { createWatches } from "../../packages/apps/src/server/watches.js";

// The apps' background loop (watches, then scripts' due jobs, then pruning): a part that fails says so in the server's
// log and never stops the others, so a broken watch claim never leaves every job unrun, unseen.
const broken = new Error("watch claim broke");
const watchesFailing = () => createWatches({
  resources: { appWatches: { withTransaction: async () => { throw broken; } } },
  systemContext: () => ({})
});
const settle = async (done) => {
  for (let turn = 0; turn < 20 && !done(); turn += 1) await new Promise(setImmediate);
};

test("a watch claim that fails is logged, and the due jobs still run", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  let ran = 0;
  const loop = watchesFailing().start({ prune: async () => {}, also: async () => { ran += 1; }, notices: { subscribeAll: () => () => {} } });
  await settle(() => ran > 0);
  await loop.drain(0);
  assert.equal(ran, 1, "the due jobs ran");
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [["The apps' background loop couldn't claim watches; it tries again on its next turn.", broken]]);
});
