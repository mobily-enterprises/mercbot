import assert from "node:assert/strict";
import test from "node:test";
import { withoutRepeat } from "../../packages/bots/src/server/replyChecks.js";

// After a status line, the bot's own announcement of what it's about to do goes; real answers stay.
const posted = ["Checking your calendars for Friday."];
const answer = "Friday is clear on all three calendars.";

test("an announcement after a status line is dropped, and the answer after it kept", () => {
  assert.equal(withoutRepeat(`I'll check both your calendars.\n\n${answer}`, posted), answer);
  assert.equal(withoutRepeat(`I'll check your calendars first, then add it.\n\n${answer}`, posted), answer);
  assert.equal(withoutRepeat(`On it, drawing it now.\n\n${answer}`, posted), answer);
});

test("a first paragraph of two sentences of answer stays after a status line", () => {
  assert.equal(withoutRepeat(`Sure, it's done. Friday is clear.\n\n${answer}`, posted), `Sure, it's done. Friday is clear.\n\n${answer}`);
});

test("with no status line posted, nothing is dropped", () => {
  assert.equal(withoutRepeat(`I'll check both your calendars.\n\n${answer}`, []), `I'll check both your calendars.\n\n${answer}`);
});

test("a reply of one paragraph stays after a status line", () => {
  assert.equal(withoutRepeat("I'll add it once you pick a calendar.", posted), "I'll add it once you pick a calendar.");
});
