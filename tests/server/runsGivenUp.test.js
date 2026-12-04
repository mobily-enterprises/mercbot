import assert from "node:assert/strict";
import test from "node:test";
import { createBackgroundRuns } from "../../packages/bots/src/server/backgroundRuns.js";

// A run is tried at most RUN_LEASE.attempts (3) times (D-59): one whose server stopped every time is given up as failed
// on its next try, never run again, and the reason given is that its server stopped 3 times while it ran.
const seat = { id: "7", chat_id: "9", user_id: "3", workspace_id: "5" };
const GIVEN_UP = "its server stopped 3 times while it ran";

/** The background runs, with what each run's bot was asked (`asked`), said in its chat (`said`) and how its run ended. */
function backgroundRuns() {
  const asked = [];
  const said = [];
  const ended = [];
  const runs = createBackgroundRuns({
    records: {
      work: { endRoutineRun: async (_routine, outcome) => (ended.push(["routine", outcome]), { paused: false, messages: [] }), changeRoutine: async () => ({}) },
      chats: { withTransaction: async (call, work) => work(call) }
    },
    systemContext: () => ({ forWorkspace: () => ({}) }),
    meter: { track: async (_who, work) => work(), countTaskRun: async () => true },
    seats: { backgroundSeat: async () => ({ seat, call: {} }), working: async () => {}, tell: async () => {}, say: async (_seat, lines) => (said.push(...lines.map((line) => line.body.text)), []) },
    jobs: { stopAsked: async () => false, saveSteps: async () => {}, finish: async (_job, status) => (ended.push(["job", status]), true) },
    watches: { ran: async () => {}, whyNotRun: async () => null },
    respond: async () => (asked.push(1), [])
  });
  return { runs, asked, said, ended };
}

test("an app's task whose server stopped three times is given up on its fourth try: not run, failed, and said so", async () => {
  const { runs, asked, said, ended } = backgroundRuns();
  const job = { id: "21", kind: "watch", watchId: "31", botId: "7", chatBotId: "8", workspaceId: "5", userId: "3", title: "Watch: New deals", prompt: "Watch run", runId: "run-1", attempts: 4 };
  await assert.rejects(runs.runAppTask(job), { message: GIVEN_UP });
  assert.deepEqual(asked, [], "its bot isn't asked a fourth time");
  assert.deepEqual(ended, [["job", "failed"]]);
  assert.deepEqual(said, ["I couldn't finish the task from New deals, because something went wrong on my side."]);
});

test("a routine's run whose server stopped three times is given up on its fourth try, its log saying why", async (context) => {
  const logged = context.mock.method(console, "error", () => {});
  const { runs, asked } = backgroundRuns();
  const routine = { id: "11", chatBotId: "8", workspaceId: "5", madeBy: "3", name: "Check", schedule: "Every hour", instructions: "Check", timezone: "UTC", runId: "run-2", runAttempts: 4 };
  await runs.runRoutine(routine);
  assert.deepEqual(asked, [], "its bot isn't asked a fourth time");
  assert.equal(logged.mock.calls.length, 1);
  assert.match(logged.mock.calls[0].arguments[0], new RegExp(`^Routine 11 \\("Check"\\) failed: Error: ${GIVEN_UP}\\n`, "u"));
});
