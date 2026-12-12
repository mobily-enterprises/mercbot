import assert from "node:assert/strict";
import test from "node:test";
import { createShell } from "../../packages/files/src/server/shell.js";

// The command runs' sweep loop (shell.js startSweeping, D-222): it reads when the first running run, on any server,
// goes stale (its last heartbeat and staleSeconds, shellRuns.js nextStale), and sweeps only once that or the hourly part
// is due; otherwise it sleeps, sending the runs' table nothing but that read. The loop's own sleeps pass on a clock the
// test moves (Date and setTimeout), at their real length. The runs' table is a stand-in holding one heartbeat, or none.
const NOW = Date.UTC(2027, 0, 4, 9, 0, 0);
const HOUR = 3600 * 1000;

/** Turns of the event loop, for a look the clock started to read and sweep. */
async function looked() {
  for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

/**
 * A command line whose runs' table has one run running with its last heartbeat at `heartbeat` (ms), or none: when each
 * sweep stopped the stale runs (`swept`), and when the hourly part removed old runs (`hourly`). A sweep stops the run
 * once it's stale, as the table's own stopStale does.
 */
function sweeping(context, heartbeat) {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW });
  const swept = [];
  const hourly = [];
  const asked = [];
  const runs = {
    async nextStale(staleSeconds) {
      asked.push(staleSeconds);
      return heartbeat === null ? null : new Date(heartbeat + staleSeconds * 1000);
    },
    async stopStale(staleSeconds) {
      swept.push(Date.now() - NOW);
      if (heartbeat !== null && heartbeat + staleSeconds * 1000 <= Date.now()) heartbeat = null;
      return [];
    },
    async removeOld() {
      hourly.push(Date.now() - NOW);
      return 0;
    },
    runningAmong: async () => new Set()
  };
  const store = { runOutputs: async () => [], work: { list: async () => [] } };
  const shell = createShell({ store, runs, env: {}, meter: {}, internet: { limits: {}, removeOld: async () => 0 } });
  shell.startSweeping();
  context.after(() => shell.drain());
  return { swept, hourly, asked };
}

test("the sweep looks again when the first running command goes stale, its heartbeat and 90 s on, and not before", async (context) => {
  // Its last heartbeat 40 s ago: it goes stale in 50 s.
  const { swept, asked } = sweeping(context, NOW - 40_000);
  await looked();
  assert.deepEqual(swept, [0], "the first look sweeps, the hourly part being due");
  context.mock.timers.tick(49_999);
  await looked();
  assert.deepEqual(swept, [0], "nothing is swept before it goes stale");
  context.mock.timers.tick(1);
  await looked();
  assert.deepEqual(swept, [0, 50_000]);
  assert.deepEqual([...new Set(asked)], [90]);
});

test("with no command running the sweep sweeps nothing until its hourly part is due", async (context) => {
  const { swept, hourly } = sweeping(context, null);
  await looked();
  assert.deepEqual([swept, hourly], [[0], [0]]);
  // It looks at least once a minute; each look reads when the first running run goes stale, and finds none.
  for (let minute = 1; minute <= 60; minute += 1) {
    context.mock.timers.tick(60_000);
    await looked();
  }
  assert.deepEqual([swept, hourly], [[0], [0]], "nothing is swept within the hour");
  context.mock.timers.tick(1);
  await looked();
  assert.deepEqual([swept, hourly], [[0, HOUR + 1], [0, HOUR + 1]]);
});
