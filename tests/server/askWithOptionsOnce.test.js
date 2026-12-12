import assert from "node:assert/strict";
import test from "node:test";
import { buildCardTools } from "../../packages/bots/src/server/cardTools.js";

// A reply asks the person one question with options (cardTools.js): a second ask_with_options in the same reply adds
// no second card, and the bot is told it already asked.

test("a second ask_with_options in the same reply adds no card and answers that it already asked", async () => {
  const after = [];
  const { askWithOptions } = buildCardTools({ integrations: {}, after, call: {} });
  const first = await askWithOptions.execute({ question: "Which day suits you?", options: ["Monday", "Tuesday"] });
  assert.deepEqual(first, { status: "waiting_for_answer", note: "The question card is below your message; keep your message to a line and stop." });
  const second = await askWithOptions.execute({ question: "Morning or afternoon?", options: ["Morning", "Afternoon"] });
  assert.deepEqual(second, { status: "already asked" });
  assert.deepEqual(after, [{
    kind: "choice",
    role: "bot",
    body: { purpose: "question", question: "Which day suits you?", options: ["Monday", "Tuesday"], multi: false, chosen: null }
  }]);
});
