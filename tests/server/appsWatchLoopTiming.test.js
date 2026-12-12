import assert from "node:assert/strict";
import test from "node:test";
import { createWatches } from "../../packages/apps/src/server/watches.js";
import { moduleClock } from "../support/moduleClock.mjs";

// When the apps' background loop looks for work (watches.js start, D-222): news of a home's records ("apps-data") has it
// look at most every 5 s, and once more 5 s after the last news; a look that stopped at its 50 claims looks again soon,
// for the rest; otherwise it looks just past each whole minute. What has run out is cleared at most once an hour. Its
// waits pass at their real length on a clock the test moves (the loop's own timers and Date.now, and its wake loop's).
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/**
 * The loop on a stand-in home whose `due` watches each have news; each claimed one finds its table gone and is paused, so
 * one claim takes one watch. Answers the moved clock, the looks (when, on the clock, and how many claims each made), the
 * prunes' times, and `news()`, a home's "apps-data" notice, with the turns of the event loop a look it starts takes.
 * @param {import("node:test").TestContext} context
 * @param {{ due?: number }} [given]
 */
function loopOn(context, { due = 0 } = {}) {
  const clock = moduleClock(context, ["packages/notices/src/server/wakeLoop.js", "packages/apps/src/server/watches.js"], { dates: true });
  let waiting = due;
  let claimed = 0;
  const looks = [];
  const prunes = [];
  const appWatches = {
    withTransaction: async (_options, work) => work({}),
    changeHorizon: async () => "2",
    claim: async () => (waiting > 0 ? [{ id: String(waiting), workspaceId: "3", chatBotId: "11", tableId: "t_gone", enabled: true, cursor: "1" }] : []),
    patch: async () => {
      waiting -= 1;
      claimed += 1;
    }
  };
  const repository = { watchesWithNews: async () => (waiting > 0 ? [String(waiting)] : []) };
  const watches = createWatches({
    resources: { appWatches },
    repository,
    systemContext: () => ({ forWorkspace: () => ({}) }),
    registry: { loadTables: async () => [] },
    gate: {},
    apps: {},
    records: {}
  });
  let heard = null;
  const loop = watches.start({
    prune: async () => {
      prunes.push(clock.now());
    },
    also: async () => {
      looks.push({ at: clock.now(), claims: claimed });
      claimed = 0;
    },
    notices: { subscribeAll: (_kind, listener) => ((heard = listener), () => {}) }
  });
  context.after(() => loop.drain(0));
  const news = async () => {
    heard({});
    for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate);
  };
  return { clock, looks, prunes, news };
}

/** Turns of the event loop until the loop has looked `count` times and set its next timer. */
async function settled({ clock, looks }, count) {
  for (let turn = 0; turn < 100 && (looks.length < count || !clock.timeouts()); turn += 1) await new Promise(setImmediate);
  assert.equal(looks.length, count);
}

/**
 * The loop past its first look and its first minute's look, so it stands just past a whole minute (`base`), its next
 * look due the next minute: the times after it are the test's own, whatever the real time was.
 */
async function pastAMinute(context, given) {
  const loop = loopOn(context, given);
  await settled(loop, 1);
  const [fallback] = [...loop.clock.pending].map((timer) => timer.at);
  await loop.clock.advance(fallback);
  await settled(loop, 2);
  return { ...loop, base: fallback, after: () => loop.looks.slice(2).map((look) => look.at - fallback) };
}

test("news soon after a look has the loop look again 5 s after that look, however much news comes", async (context) => {
  const loop = await pastAMinute(context);
  await loop.clock.advance(1000);
  await loop.news();
  await loop.clock.advance(1000);
  await loop.news();
  await loop.clock.advance(2999);
  assert.deepEqual(loop.after(), [], "no look before 5 s have passed since the last one");
  await loop.clock.advance(1);
  assert.deepEqual(loop.after(), [5000]);
});

test("the loop looks once more 5 s after the last news, then not until the next minute", async (context) => {
  const loop = await pastAMinute(context);
  await loop.clock.advance(1000);
  await loop.news();
  await loop.clock.advance(1000);
  await loop.news();
  await loop.clock.advance(MINUTE_MS - 2001);
  assert.deepEqual(loop.after(), [5000, 7000]);
  await loop.clock.advance(1);
  assert.deepEqual(loop.after(), [5000, 7000, MINUTE_MS]);
});

test("a look that stopped at its 50 claims looks again a second later, for the rest", async (context) => {
  const loop = loopOn(context, { due: 51 });
  await settled(loop, 1);
  await loop.clock.advance(1000);
  await settled(loop, 2);
  assert.deepEqual(loop.looks, [{ at: 0, claims: 50 }, { at: 1000, claims: 1 }]);
});

test("what has run out is cleared at the first look and then at most once an hour, however often the loop looks", async (context) => {
  const loop = await pastAMinute(context);
  // The loop looks each minute from `base`; the first look more than an hour after the first clear clears again.
  const second = loop.base + Math.ceil((HOUR_MS + 1 - loop.base) / MINUTE_MS) * MINUTE_MS;
  await loop.clock.advance(second - loop.base - 1);
  assert.deepEqual(loop.prunes, [0], "an hour of looks, each minute, cleared nothing more");
  await loop.clock.advance(1);
  assert.deepEqual(loop.prunes, [0, second]);
});
