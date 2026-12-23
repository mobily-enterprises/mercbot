import assert from "node:assert/strict";
import test from "node:test";
import { remindOnRepeat } from "@jskit-ai/agent/server";

// The same call over and over gets a reminder at the 3rd, 5th and 8th time in a row (D-48, after
// DeepSeek Harness G1); a different call starts the count again, and argument order doesn't matter.
const SAME = "You are repeating the exact same tool call with identical arguments. Carefully look at the previous result before calling again: if the task isn't done, try a different approach or different arguments instead of repeating the call.";
const inARow = (n) => `This is call number ${n} in a row of read_file with these exact arguments, and it isn't making progress. Don't call it with these arguments again: look at the latest result and choose a different action or different arguments, or finish if you already have enough.`;

/** Two tools sharing one count of repeats, as a run's tools do: read_file answers its path, list_files a list. */
function tools() {
  const repeats = { key: "", count: 0 };
  const tool = { id: "read_file", execute: async ({ path }) => ({ text: path }) };
  const other = { id: "list_files", execute: async () => ["a"] };
  remindOnRepeat(tool, repeats);
  remindOnRepeat(other, repeats);
  return { tool, other };
}

/** `tool` called `times` times in a row with the same arguments, written in either order. */
async function repeatedCalls(tool, times = 8) {
  const calls = [];
  for (let n = 0; n < times; n += 1) calls.push(await tool.execute(n % 2 ? { path: "x", from: 1 } : { from: 1, path: "x" }));
  return calls;
}

test("the 3rd, 5th and 8th identical call in a row get a reminder, whatever the order of their arguments", async () => {
  const calls = await repeatedCalls(tools().tool);
  assert.deepEqual(calls.map((result) => Boolean(result.reminder)), [false, false, true, false, true, false, false, true]);
});

test("the 3rd call's reminder says it repeats, the 5th's and 8th's name how many in a row", async () => {
  const calls = await repeatedCalls(tools().tool);
  assert.deepEqual([calls[2].reminder, calls[4].reminder, calls[7].reminder], [SAME, inARow(5), inARow(8)]);
});

test("a reminded call keeps its own result", async () => {
  const calls = await repeatedCalls(tools().tool, 3);
  assert.deepEqual(calls[2], { text: "x", reminder: SAME });
});

test("a different call starts the count again", async () => {
  const { tool, other } = tools();
  await repeatedCalls(tool, 2);
  assert.deepEqual(await other.execute({}), ["a"]);
  assert.deepEqual(await tool.execute({ path: "x", from: 1 }), { text: "x" });
});

test("a list result comes wrapped, with its reminder", async () => {
  const { other } = tools();
  await other.execute({});
  await other.execute({});
  assert.deepEqual(await other.execute({}), { result: ["a"], reminder: SAME });
});
