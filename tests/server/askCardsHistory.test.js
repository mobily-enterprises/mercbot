import assert from "node:assert/strict";
import test from "node:test";
import { toModelHistory } from "../../packages/bots/src/server/botAgent.js";

// A card for what refused work needs (D-281, askCards.js askHistory) as its bot reads it back: open, the bot's own note
// that it waits for its person; answered, the person's word that they did it, so the refused work is tried again.

const askCard = (chosen) => ({
  id: "40",
  kind: "choice",
  role: "bot",
  authorBotId: "7",
  body: { purpose: "ask", question: "Agree to the test copy's terms", options: ["Agree"], multi: false, chosen, ask: { code: "terms" }, for: { id: "1", name: "Pat" } }
});

test("an open ask card reads as the bot's note that it waits for its person, the only place to do it", () => {
  assert.deepEqual(toModelHistory([askCard(null)], { botId: "7" }), [{
    role: "assistant",
    content: "(Card for Pat to agree to the test copy's terms shown in this chat, waiting for them: it's the only place to do it.)"
  }]);
});

test("an answered ask card reads as the person saying they did it, and to try the refused work again", () => {
  assert.deepEqual(toModelHistory([askCard("Agree")], { botId: "7" }), [
    { role: "user", content: "(Pat did it on the card: Agree to the test copy's terms. Try again what was refused.)" }
  ]);
});
