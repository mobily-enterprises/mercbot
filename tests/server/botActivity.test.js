import assert from "node:assert/strict";
import test from "node:test";
import { reactionTo } from "../../packages/bots/src/server/botWriting.js";

// The bot's reaction to a person's message for it (D-155, amended 7 Dec 2026), picked from the message's words with no
// model: thanks, good news, a laugh, praise and a short yes each have theirs, in that order, and anything else is looked
// into; a message with no words has none, unless something is attached.

test("thanks gets a heart, before any other words it has", () => {
  assert.deepEqual(["Thanks!", "thank you so much, that's perfect", "Cheers Otto", "I love it"].map((text) => reactionTo({ text })), ["❤️", "❤️", "❤️", "❤️"]);
});

test("good news gets a party, a laugh a laughing face, praise raised hands", () => {
  assert.deepEqual(["We got the house!", "Congratulations to Ana", "I passed the exam 🎉"].map((text) => reactionTo({ text })), ["🎉", "🎉", "🎉"]);
  assert.deepEqual(["Haha, fair enough", "lol no", "that's 😂"].map((text) => reactionTo({ text })), ["😂", "😂", "😂"]);
  assert.deepEqual(["Awesome, well done", "Brilliant work", "let's go"].map((text) => reactionTo({ text })), ["🙌", "🙌", "🙌"]);
});

test("a short yes gets a thumbs up; a yes with more to do is looked into", () => {
  assert.deepEqual(["ok", "Sounds good.", "Yes!", "got it"].map((text) => reactionTo({ text })), ["👍", "👍", "👍", "👍"]);
  assert.equal(reactionTo({ text: "Yes, and book the train for Friday" }), "👀");
});

test("anything else is looked into; mentions don't count as words, and a message with no words has none unless something is attached", () => {
  assert.equal(reactionTo({ text: "<@bot:8> when's the next train to Turin?" }), "👀");
  assert.equal(reactionTo({ text: "<@bot:8>" }), null);
  assert.equal(reactionTo({ text: "" }), null);
  assert.equal(reactionTo({ text: "", attachments: [{ path: "/files/chat/plan.pdf" }] }), "👀");
});
