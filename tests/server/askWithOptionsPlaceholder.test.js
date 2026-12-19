import assert from "node:assert/strict";
import test from "node:test";
import { buildCardTools } from "../../packages/bots/src/server/cardTools.js";

// ask_with_options shows a real card the person can answer (cardTools.js): a question that calls itself a placeholder or
// tells the person to ignore it is no question, so it's refused and no card is posted. A bot once tried a tool out with
// "Placeholder — ignore." and options "a" and "b", and the person got the card.

const REFUSED = Object.freeze({
  error: "That isn't a real question: ask_with_options shows the person a card to answer, so never use it to try something out. " +
    "Ask a real question with real answers, or none."
});

test("a question that calls itself a placeholder or says to ignore it is refused, and no card is posted", async () => {
  const after = [];
  const { askWithOptions } = buildCardTools({ integrations: {}, after, call: {} });
  for (const question of ["Placeholder — ignore.", "Test question, please ignore", "Ignore this", "Dummy question?", "Lorem ipsum dolor?"]) {
    assert.deepEqual(await askWithOptions.execute({ question, options: ["a", "b"] }), REFUSED, question);
  }
  assert.deepEqual(after, []);
});

test("a real question that only mentions ignoring something still gets its card", async () => {
  const after = [];
  const { askWithOptions } = buildCardTools({ integrations: {}, after, call: {} });
  const asked = await askWithOptions.execute({ question: "Should I ignore newsletters in the digest?", options: ["Yes", "No"] });
  assert.equal(asked.status, "waiting_for_answer");
  assert.equal(after.length, 1);
});

test("a real question about ignoring something, or about placeholders or dummy data, still gets its card", async () => {
  const questions = [
    "Which of these senders should I ignore?",
    "Should I keep it or ignore it?",
    "Ignore newsletters from now on?",
    "Ignore it?",
    "Should the demo use dummy data or real data?",
    "Use a placeholder image until you send the photo?",
    "Test run first, or go live?"
  ];
  for (const question of questions) {
    const after = [];
    const { askWithOptions } = buildCardTools({ integrations: {}, after, call: {} });
    assert.equal((await askWithOptions.execute({ question, options: ["Yes", "No"] })).status, "waiting_for_answer", question);
    assert.equal(after.length, 1, question);
  }
});
