import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/computer/src/server/registerRoutes.js";

// Settings → Reset (D14) over computers that hold their reset until the test lets them finish: the chats the person is
// alone in come from one read (records.chats.aloneIn), and their computers are reset a few at a time, not every one at
// once, so one person's Reset never starts dozens of computers' work together. A failed one is counted in the answer.

/** The Reset route on stand-ins: `alone` the chats the caller is alone in, each with a computer, whose resets wait. */
function resetRoute(alone) {
  const started = [];
  const finishers = [];
  const computer = {
    existing: async (ids) => new Set(ids),
    reset: (computerId) => new Promise((resolve, reject) => {
      started.push(computerId);
      finishers.push({ resolve, reject });
    })
  };
  const records = { directory: {}, chats: { aloneIn: async () => alone } };
  let handler = null;
  registerRoutes({ router: { register: (method, path, _options, registered) => {
    if (`${method} ${path}` === "POST /api/w/:workspaceSlug/computers/reset") handler = registered;
  } } }, { computer, files: {}, records, streams: new Set(), meter: {} });
  const answered = {};
  const reply = {
    code(status) { answered.status = status; return reply; },
    send(sent) { answered.body = sent; return reply; }
  };
  const request = { workspace: { id: "3" }, user: { id: "2" }, permissions: [], params: {}, body: {}, query: {}, callOptions: async () => ({}) };
  /** Waits until every reset the route starts before one finishes has started: the stand-ins leave nothing else pending. */
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  return {
    run: () => handler(request, reply).then(() => ({ status: answered.status ?? 200, body: answered.body })),
    started,
    finishers,
    settled
  };
}

test("Settings → Reset resets three computers at a time, the next three once those are done", async () => {
  const alone = ["11", "12", "13", "14", "15", "16", "17"];
  const route = resetRoute(alone);
  const done = route.run();
  await route.settled();
  assert.deepEqual(route.started, ["11", "12", "13"], "three start together");
  for (const { resolve } of route.finishers.splice(0)) resolve();
  await route.settled();
  assert.deepEqual(route.started, ["11", "12", "13", "14", "15", "16"], "the next three once the first are done");
  for (const { resolve } of route.finishers.splice(0)) resolve();
  await route.settled();
  assert.deepEqual(route.started, alone);
  for (const { resolve } of route.finishers.splice(0)) resolve();
  assert.deepEqual(await done, { status: 200, body: { reset: 7 } });
});

test("Settings → Reset goes on past a computer that fails, and says how many of them failed", async () => {
  const route = resetRoute(["11", "12", "13", "14"]);
  const done = route.run();
  await route.settled();
  route.finishers[0].resolve();
  route.finishers[1].reject(new Error("The computer's server didn't answer."));
  route.finishers[2].resolve();
  route.finishers.splice(0);
  await route.settled();
  assert.deepEqual(route.started, ["11", "12", "13", "14"], "the fourth still starts");
  route.finishers[0].resolve();
  assert.deepEqual(await done, { status: 502, body: { error: "1 of 4 computers couldn't be reset. Try again.", code: "computer_reset_failed" } });
});
