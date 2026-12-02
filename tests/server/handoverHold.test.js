import assert from "node:assert/strict";
import test from "node:test";
import { instructionsFor } from "../../packages/bots/src/server/botAgent.js";
import { CLAIM_CHECKS } from "../../packages/bots/src/server/replyChecks.js";

// D-153: work a bot leaves on its screen for the person (drafts, a filled form, a page ready to submit) waits only with
// a hand-over's card, whose hold keeps the computer awake for them. Its rules say so, and a reply that says it left
// work there without the card is sent back once. No model is called: the checks read the reply and the run.
const run = ({ card = false, tools = { askForHelp: {} } } = {}) => ({
  tools,
  attempted: [],
  after: [],
  picturesOn: false,
  showsCard: () => card,
  madePicture: () => false,
  savedFiles: () => []
});
const checks = (turn, text) => CLAIM_CHECKS.map((check) => check(turn, text, "")).filter(Boolean);
const LEFT_READY = "The five Facebook drafts and both Instagram posts are ready on my screen for you to check and send.";

test("a reply saying work is left ready on its screen, with no hand-over card, is sent back once to hand the screen over", () => {
  for (const text of [
    LEFT_READY,
    "I've filled in the form in my browser, so you can press Submit when you're ready.",
    "Everything's set up on my computer, ready to send."
  ]) {
    assert.deepEqual(checks(run(), text), [
      "(Check from Mercbot: you said you've left work on your screen for the person, but you didn't call ask_for_help, so " +
        "there's no card: they can't reach your screen, and it goes to sleep after 5 idle minutes, losing what's open there. " +
        "Call ask_for_help now with what they should do there, or tell them plainly what you will do instead.)"
    ], text);
  }
});

test("work left on its screen with the hand-over's card, and words about its screen that leave nothing for the person, aren't sent back", () => {
  assert.deepEqual(checks(run({ card: true }), LEFT_READY), []);
  assert.deepEqual(checks(run({ tools: {} }), LEFT_READY), [], "a bot without ask_for_help has no screen to hand over");
  for (const text of [
    "I opened the shop's page in my browser: the jacket is $120.",
    "I'll keep the page open on my computer while I compare prices."
  ]) {
    assert.deepEqual(checks(run(), text), [], text);
  }
});

test("every bot is told that work it leaves on its screen for the person ends with the hand-over's card", () => {
  assert.ok(instructionsFor({ id: "1", name: "Ada" }).includes(
    "When you leave anything on your screen for the person to check, finish or send (drafts, a filled form, a page ready to submit), " +
      "end with ask_for_help, not a plain message: only its card keeps your screen open for them."
  ));
});
