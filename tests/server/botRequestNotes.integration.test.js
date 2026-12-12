import assert from "node:assert/strict";
import test from "node:test";
import { askingChat, requestOf, settle } from "../support/botRequestChats.mjs";

// What a request between bots (botRequests.js, D-46, O22) answers each bot's tool, against the disposable test database,
// with scripted replies in place of the model: the asking bot hears whom it asked; the asked bot, that its question went
// back and, at the end, whom its answer goes back to; the asking bot, that its answer to the question went back.

test("each bot's request tool tells it where its words went, the asked bot's answer naming the bot that asked", async (context) => {
  const told = {};
  const f = await askingChat(context, ["Asker", "Ledger"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (prompt.includes("asks about what you asked")) {
          told.answerBot = await tools.answerBot.execute({ answer: "This year's March." });
          return { text: "Answered Ledger.", transcript: [] };
        }
        if (prompt.includes("finished what you asked")) return { text: "The totals are in.", transcript: [] };
        told.askBot = await tools.askBot.execute({ bot: f.name("Ledger"), brief: "Work out the March totals." });
        return { text: "Asked Ledger.", transcript: [] };
      }
      if (prompt.includes("answered your last question")) {
        told.answer = await tools.answerRequest.execute({ answer: "1,204 euros." });
        return { text: "Sent the totals.", transcript: [] };
      }
      told.askBack = await tools.askBack.execute({ question: "Which year's March?" });
      return { text: "Asked which March.", transcript: [] };
    }
  });
  await f.ask("Get Ledger to work out the March totals");
  await settle(f);
  assert.equal((await requestOf(f)).status, "done");
  assert.deepEqual(told, {
    askBot: {
      status: "asked",
      note: `Say in one line that you've asked ${f.name("Ledger")} and will carry on when it answers. Don't do the work yourself meanwhile.`
    },
    askBack: { status: "asked", note: "Your question has gone to the bot that asked. Stop here and wait for its answer." },
    answerBot: { status: "answered", note: "Your answer has gone back. Say in one line that you've answered it." },
    answer: { status: "answered", note: `Your answer goes back to ${f.name("Asker")}. Say in one line that you've sent it.` }
  });
});
