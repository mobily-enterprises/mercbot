import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";

// A server stopping (D-19) closes its script pool: a run still waiting for its turn then is refused, and no worker is
// started for it; the run under way finishes.
test("a run waiting for its turn when the pool closes is refused, and the run under way finishes", async () => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  let asked;
  const asking = new Promise((resolve) => (asked = resolve));
  let answer;
  const answered = new Promise((resolve) => (answer = resolve));
  const run = (code, call) => pool.run({ code, input: {}, cpuMs: 1000, memory: 16 * 1024 * 1024, wallMs: 10_000, host: { records: { list: true } }, call });
  const first = run("async function main() { return await records.list(\"notes\"); }", async () => {
    asked();
    return answered;
  });
  await asking;
  const second = run("async function main() { return 2; }", async () => null);
  const closing = pool.close();
  answer(1);
  assert.equal((await first).value, 1);
  await assert.rejects(second, { message: "scripts are stopping on this server" });
  await closing;
});
