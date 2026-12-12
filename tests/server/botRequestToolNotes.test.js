import assert from "node:assert/strict";
import test from "node:test";
import { buildBotRequestTools } from "../../packages/bots/src/server/botRequestTools.js";

// What the tools for working with the home's other bots (botRequestTools.js, D-46, O22) answer the bot that calls them:
// a hand-off or an ask names the bot it went to, and says what to tell the person; a refusal is its words alone; the
// answering tools hand the trimmed text on and answer as the request does (botRequests.js, whose own answers
// botRequestNotes.integration.test.js pins). The requests are a stand-in that keeps what it was given.

/** The tools over a stand-in for the requests, answering each call with `answers[name]`, keeping each call in `calls`. */
function toolsOver(answers, { answering = false, asking = false } = {}) {
  const calls = [];
  const kept = (name) => async (...args) => (calls.push([name, ...args]), answers[name]);
  const requestTools = {
    handOff: kept("handOff"),
    ask: kept("ask"),
    ...(answering ? { answer: kept("answer"), askBack: kept("askBack") } : {}),
    ...(asking ? { answerBot: kept("answerBot") } : {})
  };
  return { tools: buildBotRequestTools({ requestTools, goalOperations: null }), calls };
}

test("passing a task on answers that it's passed on, naming the bot that will answer the person here", async () => {
  const { tools, calls } = toolsOver({ handOff: { target: { name: "Ledger" } } });
  assert.deepEqual(await tools.messageBot.execute({ bot: "Ledger", task: "  Work out the March totals.  " }), {
    status: "passed on",
    note: "Say in one line that you've passed it to Ledger, who will answer them here."
  });
  assert.deepEqual(calls, [["handOff", "Ledger", "Work out the March totals."]], "the task trimmed");
});

test("passing a task on that's refused answers the refusal alone", async () => {
  const { tools } = toolsOver({ handOff: { error: "There's no other bot called \"Ledgr\" in this home." } });
  assert.deepEqual(await tools.messageBot.execute({ bot: "Ledgr", task: "Work out the March totals." }), {
    error: "There's no other bot called \"Ledgr\" in this home."
  });
});

test("asking a bot answers that it's asked, naming the bot, and not to do the work meanwhile", async () => {
  const { tools, calls } = toolsOver({ ask: { target: { name: "Ledger" } } });
  assert.deepEqual(await tools.askBot.execute({ bot: "Ledger", brief: " The March totals, please. " }), {
    status: "asked",
    note: "Say in one line that you've asked Ledger and will carry on when it answers. Don't do the work yourself meanwhile."
  });
  assert.deepEqual(calls, [["ask", "Ledger", "The March totals, please."]], "the brief trimmed");
});

test("asking a bot that's refused answers the refusal alone", async () => {
  const { tools } = toolsOver({ ask: { error: "Ledger is archived, so it can't be asked." } });
  assert.deepEqual(await tools.askBot.execute({ bot: "Ledger", brief: "The March totals, please." }), { error: "Ledger is archived, so it can't be asked." });
});

test("a bot working on a request has answer_request and ask_back, which hand on the trimmed text and answer as the request does", async () => {
  const answered = { status: "answered", note: "Your answer goes back to Pip. Say in one line that you've sent it." };
  const asked = { status: "asked", note: "Your question has gone to the bot that asked. Stop here and wait for its answer." };
  const { tools, calls } = toolsOver({ answer: answered, askBack: asked }, { answering: true });
  assert.deepEqual(await tools.answerRequest.execute({ answer: " 1,204 euros. " }), answered);
  assert.deepEqual(await tools.askBack.execute({ question: " Which March? " }), asked);
  assert.deepEqual(calls, [["answer", "1,204 euros."], ["askBack", "Which March?"]]);
  assert.equal(tools.answerBot, undefined, "no question of its own waits on it");
});

test("a bot whose ask waits on a question has answer_bot, which hands on the trimmed text and answers as the request does", async () => {
  const answered = { status: "answered", note: "Your answer has gone back. Say in one line that you've answered it." };
  const { tools, calls } = toolsOver({ answerBot: answered }, { asking: true });
  assert.deepEqual(await tools.answerBot.execute({ answer: " This year's. " }), answered);
  assert.deepEqual(calls, [["answerBot", "This year's."]]);
  assert.deepEqual([tools.answerRequest, tools.askBack], [undefined, undefined], "it isn't working on a request");
});
