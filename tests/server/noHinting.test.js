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

// The one time a bot speaks of a chat it can't read here is when someone asks it about that chat (cutReplies.test.js
// checks what it says then): the rule after this one, which this one says, so the two never pull against each other.
test("a bot's instructions speak of a chat it can't read here only when someone asks about it", () => {
  assert.match(instructionsFor(), /without saying why\. Only when someone asks you about a chat you can't read here do you speak of it, as the next rule says\.\nAsked about a chat you can't read here, /u);
});

// A bot guessing aloud at a surprise that might be planned gives it away as surely as hinting at one (2026-12-19).
test("a bot's instructions forbid speculating about surprises or secrets that might be kept for someone", () => {
  assert.match(instructionsFor(), /no date, chat or place where the rest is\. Never speculate about surprises, secrets or plans that might be kept for someone, even as a joke\./u);
});
