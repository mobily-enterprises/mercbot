import assert from "node:assert/strict";
import test from "node:test";
import { APICallError } from "ai";
import { writeScript } from "../../packages/bots/src/server/scriptWriter.js";

// The Builder's script loop when its model call fails (quality pass, 2026-12-06): each round is kept for the app's
// Logic tab, which people read, so a provider's own failure ("Incorrect API key provided: sk-…") goes to the log in a
// few words and the round says only that the AI provider didn't answer.

/** The scripts and registry a round reads and records through, keeping each round's record. */
function writing() {
  const rounds = [];
  return {
    rounds,
    base: {
      scripts: {
        appOf: async () => ({ id: "1" }),
        checkScript: () => ({ errors: [] }),
        recordRound: async (_appId, _key, round, outcome) => rounds.push([round, outcome])
      },
      registry: { loadTables: async () => [] },
      call: {},
      actor: { type: "bot", id: "7" },
      app: "notes",
      key: "count",
      kind: "source",
      job: "Count the notes."
    }
  };
}

test("a provider's failure never reaches the Logic tab or the Builder in its own words: the round says it didn't answer", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const { rounds, base } = writing();
  const refused = new APICallError({
    message: "Incorrect API key provided: sk-proj-abc123",
    url: "https://models.example/v1/chat/completions",
    requestBodyValues: {},
    statusCode: 401,
    isRetryable: false
  });
  const written = await writeScript({ ...base, model: async () => { throw refused; } });
  const failures = [{
    error: "the model couldn't answer: The AI provider didn't answer just now. Stopped after this round, as another would fail the same way: try writing it again later."
  }];
  assert.deepEqual([written.status, written.rounds, written.failures], ["not saved", 1, failures]);
  assert.deepEqual(rounds, [[1, { passed: 0, failed: 1, failures }]]);
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [
    ["Writing the script count: its model call failed (status 401): Incorrect API key provided: sk-proj-abc123"]
  ]);
});
