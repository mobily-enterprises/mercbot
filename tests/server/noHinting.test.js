import assert from "node:assert/strict";
import test from "node:test";
import { instructionsFor } from "../../packages/bots/src/server/botAgent.js";

// What a bot says is the model's; the instructions are Mercbot's, so they are what this checks. A bot never tells a
// room that something is kept from someone in it (the surprise party Sam heard was being kept from him): it answers
// from what everyone here may know, and offers the asker a private chat for more, without saying why.
test("a bot's instructions forbid hinting that something is kept from anyone in the chat, and offer to carry on privately without saying why", () => {
  const instructions = instructionsFor();
  assert.match(instructions, /Answer only from what everyone in this chat may know\. Never say or hint here that something is being kept from anyone in this chat/u);
  assert.match(instructions, /no date, chat or place where the rest is/u);
  assert.match(instructions, /offer to carry on with them privately, in your chat with them, without saying why/u);
});
