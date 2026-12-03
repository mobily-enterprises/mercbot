import assert from "node:assert/strict";
import test from "node:test";
import { messageBody } from "../../packages/bots/src/server/botRows.js";

// A person's message as it's kept (botRows.js messageBody): its refusals say what was refused and what to do.

test("a message past 8,000 characters is refused with the limit, its length and what to do instead", () => {
  assert.equal(messageBody({ text: "x".repeat(8000) }).text.length, 8000, "8,000 characters go in");
  assert.throws(() => messageBody({ text: "x".repeat(9500) }), {
    statusCode: 400,
    code: "bots_message_too_long",
    message: "That message is 9,500 characters long, and a message holds up to 8,000. Shorten it, or attach the text as a file."
  });
});
