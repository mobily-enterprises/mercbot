import assert from "node:assert/strict";
import test from "node:test";
import { createEvalRecorder } from "../../scripts/agentEvalMeter.mjs";

// Our side of the agent evals (scripts/agent-evals-ours.mjs) keeps the meter's figures in memory, so its recorder answers
// what the account's does (usage.js spentSince): what a person's work on one bot in a home has cost since a moment, in
// dollars, only in one chat when it names one. A goal's rounds ask it before each round (chatTurns.js `spent`).

const ANNA = { workspaceId: "5", userId: "7", botId: "9" };

/** A recorder on a clock the test sets, and a call it counts at `at`, for `who`, costing `dollars` as its provider said. */
function counted() {
  let at = new Date("2026-12-20T10:00:00Z");
  const recorder = createEvalRecorder({ now: () => at });
  const call = async (who, dollars, when) => {
    at = new Date(when);
    const ticket = await recorder.open({ provider: "together", chatId: null, ...who });
    await recorder.finish(ticket, { state: "done", cacheHit: 0, cacheMiss: 10, output: 5, reportedCost: dollars });
  };
  return { recorder, call };
}

test("the evals' spentSince is a person's work on one bot in a home since a moment, in dollars", async () => {
  const { recorder, call } = counted();
  await call({ ...ANNA, chatId: "41" }, 0.25, "2026-12-20T10:00:00Z");
  await call({ ...ANNA, chatId: "42" }, 0.5, "2026-12-20T11:00:00Z");
  await call({ ...ANNA, userId: "8" }, 2, "2026-12-20T11:00:00Z");
  await call({ ...ANNA, botId: "10" }, 4, "2026-12-20T11:00:00Z");
  await call({ ...ANNA, workspaceId: "6" }, 8, "2026-12-20T11:00:00Z");

  assert.equal(await recorder.spentSince({ ...ANNA, since: "2026-12-20T09:00:00Z" }), 0.75);
  assert.equal(await recorder.spentSince({ ...ANNA, since: new Date("2026-12-20T10:30:00Z") }), 0.5, "only the calls since the moment");
});

test("the evals' spentSince with a chat counts only that chat's work", async () => {
  const { recorder, call } = counted();
  await call({ ...ANNA, chatId: "41" }, 0.25, "2026-12-20T10:00:00Z");
  await call({ ...ANNA, chatId: "42" }, 0.5, "2026-12-20T10:00:00Z");
  await call(ANNA, 1, "2026-12-20T10:00:00Z");

  assert.equal(await recorder.spentSince({ ...ANNA, chatId: "41", since: "2026-12-20T09:00:00Z" }), 0.25);
});

test("the evals' recorder hands each call's figures on, its cost in nanodollars, 0 where its provider said none", async () => {
  const heard = [];
  const recorder = createEvalRecorder({ onCall: (event) => heard.push(event) });
  await recorder.finish(await recorder.open({ provider: "together", ...ANNA }), { state: "done", cacheHit: 3, cacheMiss: 10, output: 5, reportedCost: 0.002 });
  await recorder.finish(await recorder.open({ provider: "together", ...ANNA }), { state: "done", cacheHit: 0, cacheMiss: 1, output: 1 });

  assert.deepEqual(heard.map(({ kind, cacheHit, cacheMiss, output, costNano }) => ({ kind, cacheHit, cacheMiss, output, costNano })), [
    { kind: "model", cacheHit: 3, cacheMiss: 10, output: 5, costNano: 2_000_000 },
    { kind: "model", cacheHit: 0, cacheMiss: 1, output: 1, costNano: 0 }
  ]);
});
