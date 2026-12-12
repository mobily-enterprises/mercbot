import assert from "node:assert/strict";
import { test } from "node:test";
import { createMeter, createMeteredFetch } from "../../packages/account/src/server/meter.js";
import { createBackgroundRuns } from "../../packages/bots/src/server/backgroundRuns.js";
import { installFetch } from "../support/routeFetch.mjs";

// What a task Apps queued is recorded as being for (backgroundRuns.js, usage_events.purpose): a watch's run, a finished
// command's report, a button's hand-off. Through the real meter, with a recorder that keeps what each AI call was opened
// for, and a provider stand-in in place of the network.

const seat = { id: "7", chat_id: "9", user_id: "3", workspace_id: "5" };

/** The purpose the one AI call of a task of `kind` was recorded for, in the test of `context`. */
async function purposeOf(context, kind) {
  installFetch(context, async () => new Response(JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1 } }), { headers: { "content-type": "application/json" } }));
  const opened = [];
  const recorder = { open: async (call) => (opened.push(call.work), { id: "1" }), finish: async () => true };
  const runs = createBackgroundRuns({
    records: {},
    systemContext: () => ({ forWorkspace: () => ({}) }),
    meter: { ...createMeter({ recorder }), countTaskRun: async () => true },
    seats: { backgroundSeat: async () => ({ seat, call: {} }), working: async () => {}, tell: async () => {}, say: async () => [] },
    jobs: null,
    watches: { ran: async () => {}, whyNotRun: async () => null },
    respond: async () => {
      await createMeteredFetch({}, "deepinfra")("https://provider", { method: "POST", body: "{}" });
      return [];
    }
  });
  await runs.runAppTask({ id: "21", kind, watchId: "31", botId: "7", chatBotId: "8", workspaceId: "5", userId: "3", title: "Task from Deals", prompt: "Do it", attempts: 1 });
  return opened;
}

test("a watch's run is recorded as watch_run", async (context) => {
  assert.deepEqual(await purposeOf(context, "watch"), ["watch_run"]);
});

test("a finished command's report is recorded as command_done", async (context) => {
  assert.deepEqual(await purposeOf(context, "shell"), ["command_done"]);
});

test("a button's hand-off is recorded as app_task", async (context) => {
  assert.deepEqual(await purposeOf(context, "task"), ["app_task"]);
});
