import assert from "node:assert/strict";
import test from "node:test";
import { createBuilderTakeover } from "../../packages/bots/src/server/builderTakeover.js";

// The Builder takes over an update whose records couldn't come along (D-169): the failure is posted in the app's chat
// with the Builder as the person's own message, and the chat's bots answer it by themselves, after it, with no page.

test("the failure is posted as the person's message and the Builder's reply starts after it, unwaited", async () => {
  const calls = [];
  let replied = null;
  const chat = {
    sendMessage: async (chatId, input, options) => {
      calls.push(["send", chatId, input, options]);
      return { messages: [{ id: "41", kind: "choice" }, { id: "42", kind: "text" }] };
    },
    // The reply runs on: the takeover answers before it ends.
    reply: (chatId, input, person, options) => {
      calls.push(["reply", chatId, input, person, options]);
      return new Promise((resolve) => {
        replied = resolve;
      });
    }
  };
  const options = { context: { person: "7" } };
  const answer = await createBuilderTakeover(chat).builderTakesOver(options, { chatId: 9, text: "It failed at step 2." });
  assert.deepEqual(answer, { messageId: "42" });
  assert.deepEqual(calls, [
    ["send", "9", { text: "It failed at step 2." }, options],
    ["reply", "9", { afterMessageId: "42" }, null, options]
  ]);
  replied({ messages: [] });
});

test("a reply that doesn't start is logged, never thrown at the person who pressed Update", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const chat = { sendMessage: async () => ({ messages: [{ id: "5" }] }), reply: async () => { throw new Error("no model"); } };
  assert.deepEqual(await createBuilderTakeover(chat).builderTakesOver({}, { chatId: "1", text: "x" }), { messageId: "5" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(warned.mock.calls[0].arguments[0], "The Builder's reply to a failed update didn't start; the person can ask in its chat.");
});
