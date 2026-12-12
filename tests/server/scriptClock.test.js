import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";

// A script's clock (sandbox.js CLOCK): `Date.now()` and `new Date()` read this server's moment, given as the run starts
// and again with each host call's answer, as `today()` reads its day; so what a script stamps is the server's time,
// which a test holds still. A date made from a value is that date.
const STARTED = Date.parse("2026-03-04T05:06:07.000Z");
const LIMITS = { cpuMs: 300, memory: 16 * 1024 * 1024, wallMs: 10_000 };

function poolFor(context) {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  return pool;
}

test("a script's Date reads the server's moment as its run starts", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: STARTED });
  const { value } = await poolFor(context).run({ code: "function main() { return [new Date().toISOString(), Date.now()] }", input: null, ...LIMITS, host: {}, call: async () => null });
  assert.deepEqual(value, ["2026-03-04T05:06:07.000Z", STARTED]);
});

test("a script's Date reads the server's moment again once a host call answers", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: STARTED });
  const { value } = await poolFor(context).run({
    code: "async function main() { const before = new Date().toISOString(); await web.fetch('x'); return [before, new Date().toISOString()] }",
    input: null,
    ...LIMITS,
    host: { web: { fetch: true } },
    // The call takes a minute on the server's clock.
    call: async () => (context.mock.timers.tick(60_000), null)
  });
  assert.deepEqual(value, ["2026-03-04T05:06:07.000Z", "2026-03-04T05:07:07.000Z"]);
});

test("a date a script makes from a value is that date, whatever the server's moment", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: STARTED });
  const { value } = await poolFor(context).run({
    code: "function main() { return [new Date('2020-01-01T00:00:00Z').toISOString(), new Date(0).toISOString(), Date.parse('2020-01-01T00:00:00Z'), new Date() instanceof Date] }",
    input: null,
    ...LIMITS,
    host: {},
    call: async () => null
  });
  assert.deepEqual(value, ["2020-01-01T00:00:00.000Z", "1970-01-01T00:00:00.000Z", 1577836800000, true]);
});
