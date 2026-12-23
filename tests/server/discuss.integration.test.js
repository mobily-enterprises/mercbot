import assert from "node:assert/strict";
import test from "node:test";
import { RUN_LIMITS } from "@jskit-ai/agent-runtime/server";
import { estimateAtProvider } from "../../packages/account/src/server/cost.js";
import { createMeter, createMeteredFetch, currentWork } from "../../packages/account/src/server/meter.js";
import { WORK } from "../../packages/account/src/server/providers/index.js";
import { DISCUSSION_LIMITS, discussionTokens } from "../../packages/bots/src/server/discussions.js";
import { seedChat } from "../support/chatFixtures.mjs";
import { FREE_RECORDER, botsOf, homeOfPeople, sharedNotices, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { withinOrFail } from "../support/within.mjs";

// Discuss (D-115), against the disposable test database, each test in a home of its own: a card in a chat with two or
// more bots, proposed with what it may cost (the meter's estimate), started only by its person's press; each round one
// turn per bot, that only talks and may PASS, metered to the person and the speaking bot; no round runs without a
// press; a round of passes ends it; Wrap up has one bot sum it up; the server's cap stops it mid-round; Stop ends it and
// lets go of the bots, which then answer what was written meanwhile, and a turn in progress ends at the next heartbeat;
// a discussion counts only its own turns' calls; a round whose server stopped reads as interrupted once its lease
// lapses. The model is a scripted reply that makes one call through the meter, as every AI call goes, costing what the
// script says.

const MANAGE = ["workspace.settings.update"];
// The test's prices, in nanodollars per token: what the chat AI's estimate answers.
const PER_INPUT = 1;
const PER_OUTPUT = 4;
// A model call through the meter, as every AI call goes: an answer giving `nano` input tokens, so `nano` nanodollars at
// the test's prices.
const modelCall = createMeteredFetch({}, "stand-in");
const callCosting = (nano, reported) =>
  modelCall(`data:application/json,${encodeURIComponent(JSON.stringify({
    usage: { prompt_tokens: Math.round(nano), completion_tokens: 0, ...(reported === undefined ? {} : { estimated_cost: reported }) }
  }))}`);
const isDiscussion = (prompt) => String(prompt ?? "").startsWith("(A discussion");
/** A promise held until its `release()`: a turn kept talking while the test does something meanwhile. */
function holding() {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  return { held, release };
}
const seatsOf = async (knex, chatId) => (await knex("chat_bots").where({ conversation_id: chatId }).orderBy("position")).map((row) => ({ id: String(row.id), botId: String(row.bot_id) }));

/**
 * A home of Pat (its owner), Kim and Lee, with Pat's bots Ada, Bo and Cy, and the turns, whose replies follow
 * `script(bot, prompt, options)` (a text, PASS, or a promise of either) and make one model call costing
 * `cost(bot, prompt)` nanodollars, which the recorder adds up per person and bot (the meter's spentSince, which a
 * discussion must not count by). Every turn is kept in `turns`.
 */
async function setup(context, { notices, estimateNano = null, servers = notices ? 2 : 1, records = null } = {}) {
  const spent = new Map();
  const estimates = [];
  const meter = {
    ...createMeter({ recorder: FREE_RECORDER }),
    pausedMessage: async () => null,
    estimateNano: async (input) => {
      estimates.push(input);
      if (estimateNano) return estimateNano(input);
      return (input.cacheMiss || 0) * PER_INPUT + (input.output || 0) * PER_OUTPUT;
    },
    spentSince: async ({ userId, botId }) => spent.get(`${userId}:${botId}`) || 0
  };
  const turns = [];
  // The first turn's start, which firstTurn waits for.
  let turnStarted;
  const started = new Promise((resolve) => {
    turnStarted = resolve;
  });
  const steer = { script: (bot) => `${bot.name}: a point.`, cost: () => 1000, reported: () => undefined };
  // A server of the test's; with `notices`, a second one ("B") shares the database and the notices.
  const serve = (server) => startChatTurns(context, {
    ...(notices ? { notices } : {}),
    ...(records ? { records } : {}),
    meter,
    reply: async (bot, _timeline, tools, state, prompt, options) => {
      const turn = { server, bot: bot.name, prompt, state, tools: Object.keys(tools), who: meter.currentMeter(), work: currentWork(), options };
      turns.push(turn);
      turnStarted();
      const said = await steer.script(bot, prompt, options, server);
      const cost = steer.cost(bot, prompt);
      await callCosting(cost, steer.reported(bot));
      const key = `${turn.who.userId}:${turn.who.botId}`;
      spent.set(key, (spent.get(key) || 0) + cost / 1e9);
      if (options.followUp && said === "PASS") return { text: "", transcript: [], passed: true };
      return { text: said, transcript: [] };
    }
  });
  const kit = await serve("A");
  const other = servers > 1 ? await serve("B") : null;
  const { homeId, people: [pat, kim, lee] } = await homeOfPeople(kit, ["Pat", "Kim", "Lee"]);
  const [ada, bo, cy] = await botsOf(kit, homeId, pat, ["Ada", "Bo", "Cy"]);
  const owner = memberOptions({ userId: pat, homeId, role: "owner", permissions: MANAGE });
  const as = (person) => (person === pat ? owner : kit.as(person, homeId));
  const chatOf = async (bots = [ada, bo], people = [pat, kim]) => (await seedChat(kit.knex, { homeId, people, bots, madeBy: pat })).id;
  const chat = kit.turns.chat;
  /** `person` proposes a discussion of `question`; the card. */
  const propose = async (chatId, person, question) => (await chat.discuss(chatId, { question }, as(person))).messages[0];
  const cardOf = async (cardId) => (await kit.knex("messages").where({ id: cardId }).first()).body;
  /** A press on the card, and the round it starts run to its end. */
  async function press(verb, chatId, cardId, person, input = {}) {
    const work = { start: chat.startDiscussion, round: chat.discussMore, wrap: chat.wrapUpDiscussion }[verb];
    const answer = await work(chatId, cardId, { timeZone: "Europe/Rome", ...input }, as(person));
    await kit.drain();
    return answer;
  }
  const said = async (chatId) => (await kit.knex("messages").where({ conversation_id: chatId, role: "bot", kind: "text" }).orderBy("id"))
    .map((row) => ({ bot: String(row.author_bot_id), text: row.body.text, discussion: row.body.discussion, round: row.body.round, answers: row.body.answers }));
  /** Until the first turn has started; fails naming it when none starts within 5 seconds, which only a hang takes. */
  const firstTurn = () => withinOrFail(started, "the first turn starting", 5000);
  /** The card as a page reads it now: the chat's newest page, as the person reads it. */
  const shown = async (chatId, cardId, person) =>
    (await kit.records.messages.timeline(chatId, {}, as(person))).messages.find((message) => message.id === String(cardId)).body;
  return { ...kit, other, discussions: kit.turns.discussions, meter, spent, estimates, turns, steer, homeId, pat, kim, lee, ada, bo, cy, owner, as, chatOf, chat, propose, cardOf, press, said, shown, firstTurn };
}

test("a discussion needs two bots, the chat's person and a question, and is proposed with what it may cost", async (context) => {
  const { homeId, pat, kim, lee, ada, bo, estimates, turns, as, chatOf, chat, propose, cardOf } = await setup(context);
  const lonely = await chatOf([ada]);
  await assert.rejects(propose(lonely, pat, "Paint the kitchen?"), { statusCode: 409, code: "bots_discussion_needs_bots" });
  const kitchen = await chatOf([ada, bo]);
  await assert.rejects(propose(kitchen, lee, "Paint the kitchen?"), { statusCode: 403, code: "bots_chat_join_first" }, "not in the chat");
  await assert.rejects(propose(kitchen, kim, "   "), { statusCode: 400, code: "bots_discussion_empty" });
  await assert.rejects(propose(kitchen, kim, "x".repeat(DISCUSSION_LIMITS.questionChars + 1)), { statusCode: 400, code: "bots_discussion_too_long" });
  await chat.sendMessage(kitchen, { text: "We need to decide about the kitchen" }, as(kim));

  const card = await propose(kitchen, kim, "Should we repaint the kitchen, or wait until spring?");
  assert.equal(card.kind, "discussion");
  assert.equal(String(card.authorUserId), kim, "the card is Kim's, in the chat");
  const body = await cardOf(card.id);
  assert.equal(body.status, "proposed");
  assert.deepEqual(body.for, { id: kim, name: "Kim" });
  assert.deepEqual(body.bots, [{ id: ada, name: "Ada" }, { id: bo, name: "Bo" }], "the chat's bots, in its order");
  assert.equal(body.rounds, DISCUSSION_LIMITS.defaultRounds);

  // The estimate: the chat's tokens (its messages before the card, no summary yet) on each turn's prefix, at the meter's
  // prices. The chat before the card is Kim's one message, {"text":"We need to decide about the kitchen","authorName":"Kim"}:
  // 65 characters, so 17 tokens at four characters a token.
  const expected = discussionTokens({ bots: 2, baseTokens: DISCUSSION_LIMITS.prefixTokens + 17 });
  const cost = (tokens) => tokens.input * PER_INPUT + tokens.output * PER_OUTPUT;
  assert.deepEqual(body.choices, expected.map((choice) => ({ rounds: choice.rounds, upToNano: cost(choice.all), turnNano: cost(choice.turn), wrapNano: cost(choice.wrap) })));
  assert.deepEqual(body.choices, [
    { rounds: 1, turnNano: 30017, upToNano: 93251, wrapNano: 34417 },
    { rounds: 2, turnNano: 32417, upToNano: 159285, wrapNano: 36817 },
    { rounds: 3, turnNano: 34817, upToNano: 230119, wrapNano: 39217 }
  ], "the estimate, in nano-dollars");
  assert.ok(body.choices[0].upToNano < body.choices[1].upToNano && body.choices[1].upToNano < body.choices[2].upToNano);
  assert.deepEqual(estimates.map(({ provider: _provider, ...input }) => input), [
    { workspaceId: homeId, kind: WORK.chat.kind, cacheMiss: 1e6 },
    { workspaceId: homeId, kind: WORK.chat.kind, output: 1e6 }
  ], "the home's chat AI prices, a million tokens in and a million out");
  assert.equal(turns.length, 0, "nothing runs before its Start");
});

test("only its person starts it, with 1 to 3 rounds; each round is one turn per bot that only talks, and no round runs without a press", async (context) => {
  const { homeId, pat, kim, ada, bo, turns, chatOf, propose, cardOf, press, said, drain } = await setup(context);
  const kitchen = await chatOf();
  const card = await propose(kitchen, kim, "Repaint the kitchen?");
  await assert.rejects(press("start", kitchen, card.id, pat), { statusCode: 403, code: "bots_discussion_forbidden" }, "not Pat, even an owner");
  await assert.rejects(press("start", kitchen, card.id, kim, { rounds: 4 }), { statusCode: 400, code: "bots_discussion_rounds" });
  await assert.rejects(press("round", kitchen, card.id, kim), { statusCode: 409, code: "bots_discussion_not_waiting" }, "no round before Start");
  assert.equal(turns.length, 0);

  const started = await press("start", kitchen, card.id, kim, { rounds: 2, capNano: 1e18 });
  assert.equal(started.message.body.status, "running");
  let body = await cardOf(card.id);
  assert.deepEqual([body.status, body.round, body.rounds], ["waiting", 1, 2], "round 1 ran, and it waits for a press");
  assert.equal(body.capNano, body.choices[1].upToNano, "the cap is the server's, for the rounds chosen: the page's is ignored");
  assert.deepEqual(turns.map((turn) => turn.bot), ["Ada", "Bo"], "one turn per bot, in the chat's order");
  for (const turn of turns) {
    assert.match(turn.prompt, /^\(A discussion Kim started: "Repaint the kitchen\?"\. This is round 1 of 2, with (Bo|Ada)\./u);
    assert.deepEqual(turn.tools, [], "no tools");
    assert.equal(turn.options.followUp, true, "it may PASS");
    assert.equal(turn.options.modelSettings.maxOutputTokens, DISCUSSION_LIMITS.turnOutputTokens, "its output held to the estimate's");
    assert.equal(turn.options.reasoning.deepseek.thinking.type, "disabled", "without reasoning");
  }
  // Usage per speaking bot, as Kim's work (R8), in the chat, in the turn of its card, as a discussion (D-73).
  const place = { chatId: String(kitchen), chatKind: "room", appId: null, turnId: String(card.id), purpose: "discussion" };
  assert.deepEqual(turns.map((turn) => turn.who), [
    { userId: kim, botId: ada, workspaceId: homeId, ...place, work: "chat" },
    { userId: kim, botId: bo, workspaceId: homeId, ...place, work: "chat" }
  ]);
  assert.deepEqual(turns.map((turn) => turn.work), ["chat", "chat"]);
  assert.deepEqual(body.spentByBot, { [ada]: 1000, [bo]: 1000 }, "what each bot's turns cost, from the meter");
  assert.equal(body.spentNano, 2000);
  const posted = await said(kitchen);
  assert.deepEqual(posted, [
    { bot: ada, text: "Ada: a point.", discussion: String(card.id), round: 1, answers: 0 },
    { bot: bo, text: "Bo: a point.", discussion: String(card.id), round: 1, answers: 0 }
  ], "each turn in the chat, naming its discussion and round, answering nobody's message");

  await drain();
  assert.equal(turns.length, 2, "nothing more runs by itself");
  await assert.rejects(press("start", kitchen, card.id, kim), { statusCode: 409, code: "bots_discussion_started" });
  await assert.rejects(press("round", kitchen, card.id, pat), { statusCode: 403, code: "bots_discussion_forbidden" });
  await press("round", kitchen, card.id, kim);
  body = await cardOf(card.id);
  assert.deepEqual([body.status, body.round, turns.length], ["waiting", 2, 4], "One more round: round 2");
  await assert.rejects(press("round", kitchen, card.id, kim), { statusCode: 409, code: "bots_discussion_rounds_done" }, "never past the rounds chosen");
});

// A discussion's turn reads the chat alone, never a seated bot's hand-off thread (2026-12-12, D-291 amended): only a turn
// that reads the chat's history for a person carries it.
test("a discussion's turn carries no hand-off thread, though its bot is seated where it worked on hand-offs", async (context) => {
  const { knex, homeId, pat, ada, bo, turns, chatOf, propose, press } = await setup(context);
  const kitchen = await chatOf([ada, bo]);
  const boSeat = (await seatsOf(knex, kitchen)).find((seat) => seat.botId === bo).id;
  await knex("bot_requests").insert({
    workspace_id: homeId, user_id: pat, kind: "pass", conversation_id: kitchen, from_chat_bot_id: boSeat, to_bot_id: ada,
    brief: "CANARY-brief: plan the week's meals.", answer: "CANARY-answer: here's the plan.", status: "done"
  });
  const card = await propose(kitchen, pat, "Repaint the kitchen?");
  await press("start", kitchen, card.id, pat, { rounds: 1 });

  const adas = turns.filter((turn) => turn.bot === "Ada");
  assert.equal(adas.length, 1);
  assert.equal(adas[0].state.match(/CANARY-[a-z]+|Your hand-off work in this chat/gu), null);
});

test("a round in which every bot passes ends it; Wrap up has one bot sum it up, and ends it", async (context) => {
  const { pat, kim, ada, cy, turns, steer, chatOf, propose, cardOf, press, said } = await setup(context);
  const kitchen = await chatOf([ada, cy]);
  const card = await propose(kitchen, pat, "New fridge?");
  steer.script = (bot, prompt) => (/round 2 of/u.test(prompt) ? "PASS" : `${bot.name}: a point.`);
  await press("start", kitchen, card.id, pat, { rounds: 3 });
  await press("round", kitchen, card.id, pat);
  let body = await cardOf(card.id);
  assert.deepEqual([body.status, body.ended, body.round], ["ended", "passed", 2], "all passed: it ends early");
  assert.deepEqual(body.passed, [ada, cy]);
  assert.equal((await said(kitchen)).length, 2, "a pass posts nothing");
  await assert.rejects(press("round", kitchen, card.id, pat), { statusCode: 409, code: "bots_discussion_not_waiting" });
  await assert.rejects(press("wrap", kitchen, card.id, pat), { statusCode: 409, code: "bots_discussion_not_waiting" });

  const other = await propose(kitchen, kim, "Paint the hall?");
  steer.script = (bot) => `${bot.name}: a point.`;
  await press("start", kitchen, other.id, kim, { rounds: 1 });
  const before = turns.length;
  await assert.rejects(press("wrap", kitchen, other.id, pat), { statusCode: 403, code: "bots_discussion_forbidden" });
  await press("wrap", kitchen, other.id, kim);
  body = await cardOf(other.id);
  assert.deepEqual([body.status, body.ended, body.wrappedBy], ["ended", "wrapped", ada]);
  const wrap = turns.slice(before);
  assert.deepEqual(wrap.map((turn) => turn.bot), ["Ada"], "one bot writes the summary");
  assert.match(wrap[0].prompt, /^\(Wrap up the discussion of "Paint the hall\?"/u);
  assert.equal(wrap[0].options.followUp, false, "a summary doesn't pass");
  assert.equal(wrap[0].options.modelSettings.maxOutputTokens, DISCUSSION_LIMITS.wrapOutputTokens);
  assert.equal((await said(kitchen)).at(-1).round, "wrap");
});

/**
 * A page of `person`'s as useChatEvents.js keeps it, hearing the bots' news: a "working" event shows or stops its bot,
 * and a "messages" event reads the chat again at once (chats.get), which shows each bot the read finds working
 * (useChatWork.js chatFromServer, the read sent after every stop heard so far). `working()` is the bots it shows working.
 */
function pageOf() {
  const page = { shows: new Map(), read: null };
  page.notices = {
    publishEach: async (_topic, people, event) => {
      if (!page.read || ![...people].map(String).includes(page.person)) return;
      if (event.type === "working") page.shows.set(String(event.botId), Boolean(event.working));
      if (event.type !== "messages" || String(event.chatId) !== page.chatId) return;
      const { chat } = await page.read();
      for (const bot of chat.bots) if (bot.working) page.shows.set(String(bot.botId), true);
    }
  };
  page.open = (chats, chatId, person, options) => {
    Object.assign(page, { chatId: String(chatId), person: String(person), read: () => chats.get(chatId, options) });
  };
  page.working = () => [...page.shows].filter(([, working]) => working).map(([botId]) => botId);
  return page;
}

test("a round in which every bot passes leaves no bot working, on a page that reads the chat again at each piece of news or on a new read", async (context) => {
  const page = pageOf();
  const { pat, ada, cy, chats, steer, as, chatOf, propose, cardOf, press } = await setup(context, { notices: page.notices, servers: 1 });
  const kitchen = await chatOf([ada, cy]);
  const card = await propose(kitchen, pat, "New fridge?");
  page.open(chats, kitchen, pat, as(pat));
  steer.script = () => "PASS";
  await press("start", kitchen, card.id, pat, { rounds: 1 });
  const body = await cardOf(card.id);
  assert.deepEqual([body.status, body.ended, body.passed], ["ended", "passed", [ada, cy]], "no bot had anything new to add");
  assert.deepEqual(page.working(), [], "the open page shows no bot working, without a reload");
  const { chat: read } = await chats.get(kitchen, as(pat));
  assert.deepEqual(read.bots.map((bot) => [bot.botId, bot.working]), [[ada, null], [cy, null]], "nor does the chat read again");
});

test("the server's cap stops it mid-round, before a turn that could pass it", async (context) => {
  const { kim, ada, bo, cy, turns, steer, chatOf, propose, cardOf, press } = await setup(context);
  const kitchen = await chatOf([ada, bo, cy]);
  const card = await propose(kitchen, kim, "Move the sofa?");
  const { choices } = await cardOf(card.id);
  // Ada's turn costs all but half a turn of the cap for 1 round: Bo's turn could pass it, so it never starts.
  const cap = choices[0].upToNano;
  steer.cost = (bot) => (bot.name === "Ada" ? cap - choices[0].turnNano / 2 : 1000);
  await press("start", kitchen, card.id, kim, { rounds: 1 });
  const body = await cardOf(card.id);
  assert.deepEqual([body.status, body.ended], ["ended", "cap"]);
  assert.deepEqual(turns.map((turn) => turn.bot), ["Ada"], "stopped mid-round: Bo and Cy never spoke");
  assert.equal(body.spentNano, Math.round(cap - choices[0].turnNano / 2), "Ada's turn, and nothing more");
  assert.ok(body.spentNano <= body.capNano, "and it never spent past the cap");
});

// Mercbot's own recorder keeps no price list (D-272): what a call may cost is unknown before it, and what it cost is its
// provider's report, else unknown.
test("where the copy knows no price, a discussion runs every turn it was started for and its card counts their cost as unknown, never $0", async (context) => {
  const { kim, ada, bo, turns, chatOf, propose, cardOf, press } = await setup(context, { estimateNano: estimateAtProvider });
  const kitchen = await chatOf();
  const card = await propose(kitchen, kim, "Tiles or wood?");
  assert.deepEqual((await cardOf(card.id)).choices.map((choice) => choice.upToNano), [null, null, null], "what it may cost is unknown");
  await press("start", kitchen, card.id, kim, { rounds: 2 });
  const body = await cardOf(card.id);
  assert.deepEqual(turns.map((turn) => turn.bot), ["Ada", "Bo"]);
  assert.deepEqual([body.status, body.ended, body.capNano], ["waiting", null, null], "no cost limit: only its rounds");
  assert.deepEqual([body.spentNano, body.unknownCalls, body.spentByBot], [0, 2, { [ada]: 0, [bo]: 0 }], "two calls of unknown cost, never $0");
});

test("where the copy knows no price, a turn whose provider reported its cost doesn't end the discussion at a cap", async (context) => {
  const { kim, ada, bo, turns, steer, chatOf, propose, cardOf, press } = await setup(context, { estimateNano: estimateAtProvider });
  const kitchen = await chatOf();
  const card = await propose(kitchen, kim, "Tiles or wood?");
  steer.reported = (bot) => (bot.name === "Ada" ? 0.000002 : undefined);
  await press("start", kitchen, card.id, kim, { rounds: 2 });
  const body = await cardOf(card.id);
  assert.deepEqual(turns.map((turn) => turn.bot), ["Ada", "Bo"], "Bo speaks after Ada's known cost");
  assert.deepEqual([body.status, body.ended], ["waiting", null]);
  assert.deepEqual([body.spentNano, body.unknownCalls, body.spentByBot], [2000, 1, { [ada]: 2000, [bo]: 0 }], "Ada's $0.000002 known, Bo's unknown");
});

test("Stop ends it for its person or a manager, and the bots then answer what was written meanwhile", async (context) => {
  const { pat, kim, lee, ada, bo, turns, steer, as, chatOf, chat, propose, cardOf, drain, said, firstTurn } = await setup(context);
  const kitchen = await chatOf([ada, bo], [pat, kim, lee]);
  const card = await propose(kitchen, kim, "Tiles or wood?");
  const { held, release } = holding();
  steer.script = (bot, prompt) => (bot.name === "Ada" && prompt.startsWith("(A discussion") ? held.then(() => "Ada: tiles.") : `${bot.name} here.`);
  await chat.startDiscussion(kitchen, card.id, { rounds: 2 }, as(kim));
  await firstTurn();

  // Lee writes to Bo meanwhile: Bo's run is the discussion's, so the message waits.
  const sent = await chat.sendMessage(kitchen, { text: "Bo, can you check the shop's hours?" }, as(lee));
  const meanwhile = await chat.reply(kitchen, { afterMessageId: sent.messages.at(-1).id }, undefined, as(lee));
  assert.equal(meanwhile.pending, true, "Bo is busy with the discussion");
  assert.deepEqual(turns.map((turn) => turn.bot), ["Ada"]);

  await assert.rejects(chat.stopDiscussion(kitchen, card.id, as(lee)), {
    statusCode: 403, code: "bots_discussion_forbidden",
    message: "Only the person who started this discussion, the person who started this chat and the home's owners and admins can stop it."
  }, "another member can't");
  const stopped = await chat.stopDiscussion(kitchen, card.id, as(pat));
  assert.deepEqual([stopped.message.body.status, stopped.message.body.ended, stopped.message.body.stoppedBy.id], ["ended", "stopped", pat], "a manager can");
  release();
  await drain();
  const body = await cardOf(card.id);
  assert.equal(body.status, "ended");
  assert.equal(body.spentByBot[ada], 1000, "the turn that was running still counts");
  assert.deepEqual(turns.map((turn) => turn.bot), ["Ada", "Bo"], "Bo's discussion turn never ran; its waiting message did");
  assert.match(turns[1].prompt, /^\(The message "Bo, can you check the shop's hours\?" arrived while you were busy/u, "Bo's turn answered Lee's message, as any reply freed later does");
  assert.equal(turns[1].who.userId, lee);
  const last = (await said(kitchen)).at(-1);
  assert.deepEqual([last.bot, last.text, last.discussion], [bo, "Bo here.", undefined]);
  assert.equal((await chat.stopDiscussion(kitchen, card.id, as(kim))).message.body.status, "ended", "stopping again changes nothing");
});

test("a bot still answering refuses the press and keeps the others free; Cancel ends a proposed card, only its person's", async (context) => {
  const { pat, kim, turns, steer, as, chatOf, chat, propose, cardOf, press, drain, firstTurn } = await setup(context);
  const kitchen = await chatOf();
  const { held, release } = holding();
  steer.script = (bot, prompt) => (prompt ? `${bot.name}: a point.` : held.then(() => `${bot.name} here.`));
  const card = await propose(kitchen, kim, "Repaint?");
  const sent = await chat.sendMessage(kitchen, { text: "Bo, are you there?" }, as(kim));
  const replying = chat.reply(kitchen, { afterMessageId: sent.messages.at(-1).id }, undefined, as(kim));
  await firstTurn();
  await assert.rejects(chat.startDiscussion(kitchen, card.id, {}, as(kim)), { statusCode: 409, code: "bots_discussion_busy", message: "Bo is still answering. Try again once it has." });
  assert.equal((await cardOf(card.id)).status, "proposed", "the card waits");
  release();
  await replying;
  await drain();
  await press("start", kitchen, card.id, kim, { rounds: 1 });
  assert.equal((await cardOf(card.id)).status, "waiting", "once Bo is free, Ada (let go after the refusal) and Bo both speak");
  assert.deepEqual(turns.map((turn) => turn.bot), ["Bo", "Ada", "Bo"]);

  const other = await propose(kitchen, kim, "Wallpaper?");
  await assert.rejects(chat.cancelDiscussion(kitchen, other.id, as(pat)), { statusCode: 403, code: "bots_discussion_forbidden" });
  assert.equal((await chat.cancelDiscussion(kitchen, other.id, as(kim))).message.body.ended, "cancelled");
  await assert.rejects(press("start", kitchen, other.id, kim), { statusCode: 409, code: "bots_discussion_started" });
  await assert.rejects(chat.cancelDiscussion(kitchen, card.id, as(kim)), { statusCode: 409, code: "bots_discussion_started" }, "a started one is stopped, not cancelled");
});

test("a discussion counts only its own turns: the person's other work with its bots meanwhile doesn't bring its cap nearer", async (context) => {
  const { kim, ada, bo, turns, steer, spent, as, chatOf, chat, propose, cardOf, drain, firstTurn } = await setup(context);
  const kitchen = await chatOf([ada, bo]);
  const elsewhere = await chatOf([ada], [kim]);
  const card = await propose(kitchen, kim, "Tiles or wood?");
  const { choices } = await cardOf(card.id);
  const { held, release } = holding();
  // Kim's other work with Ada costs twice what the whole discussion may.
  steer.cost = (_bot, prompt) => (isDiscussion(prompt) ? 1000 : 2 * choices[0].upToNano);
  steer.script = (bot, prompt) => (bot.name === "Ada" && isDiscussion(prompt) ? held.then(() => "Ada: tiles.") : `${bot.name}: sure.`);
  await chat.startDiscussion(kitchen, card.id, { rounds: 1 }, as(kim));
  await firstTurn();

  const sent = await chat.sendMessage(elsewhere, { text: "Ada, what's for dinner?" }, as(kim));
  const answer = await chat.reply(elsewhere, { afterMessageId: sent.messages.at(-1).id }, undefined, as(kim));
  assert.equal(answer.messages?.at(-1)?.body.text, "Ada: sure.", "Ada answered Kim in another chat meanwhile");
  assert.equal(spent.get(`${kim}:${ada}`), (2 * choices[0].upToNano) / 1e9, "Kim's work with Ada since it started is twice its cap");
  release();
  await drain();

  const body = await cardOf(card.id);
  assert.deepEqual([body.status, body.ended], ["waiting", null], "its cap wasn't reached: round 1 ran to its end");
  assert.deepEqual(turns.filter((turn) => isDiscussion(turn.prompt)).map((turn) => turn.bot), ["Ada", "Bo"]);
  assert.deepEqual(body.spentByBot, { [ada]: 1000, [bo]: 1000 }, "each bot's turns in it, and nothing else");
  assert.equal(body.spentNano, 2000);
});

test("a round whose server stopped reads as interrupted once its lease lapses by the database's clock, whatever the server's says, and its person carries on on the runs it left", async (context) => {
  const { knex, kim, lee, ada, bo, turns, chatOf, propose, cardOf, press, shown } = await setup(context);
  const kitchen = await chatOf([ada, bo], [kim, lee]);
  const card = await propose(kitchen, kim, "Tiles or wood?");
  await press("start", kitchen, card.id, kim, { rounds: 3 });
  // Round 2 started on a server that then stopped: the card says it runs, and the bots' runs are that server's, stale.
  const seats = await seatsOf(knex, kitchen);
  await knex("agent_runs").insert(seats.map((seat) => ({
    conversation_id: seat.id, bot_id: seat.botId, user_id: kim, heartbeat_at: knex.raw("now() - interval '5 minutes'")
  })));
  // Its lease ends `seconds` from now by the database's clock, as every server's lease is kept.
  const leased = (seconds) => knex("messages").where({ id: card.id }).update({
    body: knex.raw("body || ?::jsonb || jsonb_build_object('leaseUntil', now() + make_interval(secs => ?))", [
      JSON.stringify({ status: "running", run: "a-stopped-server", round: 2 }), seconds
    ])
  });
  // This server's clock is ten minutes off the database's, ahead and then behind: it decides nothing about a lease.
  const serverClock = (offMs) => {
    context.mock.timers.reset();
    context.mock.timers.enable({ apis: ["Date"], now: Date.now() + offMs });
  };

  serverClock(10 * 60_000);
  await leased(60);
  const holding = await shown(kitchen, card.id, lee);
  assert.equal(holding.status, "running", "while its lease holds, it runs");
  assert.equal(holding.leaseLeftMs, 60000, "and the page is told what's left of it, in whole seconds");
  await assert.rejects(press("round", kitchen, card.id, kim), { statusCode: 409, code: "bots_discussion_not_waiting" });

  serverClock(-10 * 60_000);
  await leased(-1);
  assert.equal((await shown(kitchen, card.id, lee)).status, "interrupted", "lapsed, it never reads as running");
  assert.equal((await shown(kitchen, card.id, kim)).status, "interrupted");
  const before = turns.length;
  await press("round", kitchen, card.id, kim);
  const body = await cardOf(card.id);
  assert.deepEqual([body.status, body.round], ["waiting", 3], "One more round ran, on the runs the stopped server left");
  assert.notEqual(body.run, "a-stopped-server");
  assert.deepEqual(turns.slice(before).map((turn) => turn.bot), ["Ada", "Bo"]);
  assert.equal(await knex("agent_runs").whereIn("conversation_id", seats.map((seat) => seat.id)).first(), undefined, "and let them go");
});

/** How long the stopped turn would talk, in real time: a turn Stop never reaches still ends, and the test fails. */
const TALKS_FOR_MS = 60_000;
// A round's heartbeat is its runs' own (agent-runtime's, every 15 s), and its card's lease a heartbeat past the time
// those runs go stale, on the database's clock. The heartbeat passes at its real length on a clock the test moves (the
// timer discussions.js sets, moduleClock); each renewal writes the lease that long from the database's now.
const DISCUSSIONS = "bots/src/server/discussions.js";
const HEARTBEAT_MS = RUN_LIMITS.heartbeatMs;
const LEASE_MS = RUN_LIMITS.staleSeconds * 1000 + RUN_LIMITS.heartbeatMs;

test("Stop during a turn ends it at the round's next heartbeat, which renews the card's lease while the round runs", async (context) => {
  // A renewal writes the card with a lease (setBody's `leaseMs`) in a transaction of its own: once that has committed,
  // the renewal is done, and the test waits for that write itself.
  const leased = new WeakSet();
  const committed = [];
  const watched = (records) => ({
    ...records,
    messages: {
      ...records.messages,
      setBody: (id, body, txOptions, more) => {
        if (more?.leaseMs) leased.add(txOptions);
        return records.messages.setBody(id, body, txOptions, more);
      }
    },
    chats: {
      ...records.chats,
      withTransaction: async (options, work) => {
        let tx = null;
        const answer = await records.chats.withTransaction(options, (txOptions) => {
          tx = txOptions;
          return work(txOptions);
        });
        if (tx && leased.has(tx)) committed.splice(0).forEach((done) => done());
        return answer;
      }
    }
  });
  const { knex, kim, lee, ada, bo, turns, steer, as, chatOf, chat, propose, cardOf, drain, said, shown, firstTurn } = await setup(context, { records: watched });
  const kitchen = await chatOf([ada, bo], [kim, lee]);
  const card = await propose(kitchen, kim, "Tiles or wood?");
  const clock = moduleClock(context, DISCUSSIONS);
  /** One heartbeat of the round's, and its renewal of the card's lease committed: where the lease ends now. */
  const beat = async () => {
    const renewed = withinOrFail(new Promise((resolve) => committed.push(resolve)), "the heartbeat's renewal of the card's lease");
    await clock.advance(HEARTBEAT_MS);
    await renewed;
    return (await cardOf(card.id)).leaseUntil;
  };
  // Ada's turn talks until it's stopped, or for a minute of real time at most, so a Stop that never reaches it fails
  // the test by its name rather than hanging it.
  let talkedOut = false;
  steer.script = (bot, _prompt, options) => talkedOut ? Promise.resolve(`${bot.name}: briefly.`) : new Promise((resolve, reject) => {
    const late = setTimeout(() => {
      talkedOut = true;
      resolve(`${bot.name}: at last.`);
    }, TALKS_FOR_MS);
    options.signal?.addEventListener("abort", () => {
      clearTimeout(late);
      reject(options.signal.reason);
    }, { once: true });
  });
  await chat.startDiscussion(kitchen, card.id, { rounds: 1 }, as(kim));
  await firstTurn();

  // Three heartbeats while Ada talks: each renews the lease, a whole lease from the database's now.
  const ends = [(await cardOf(card.id)).leaseUntil];
  const left = [(await shown(kitchen, card.id, lee)).leaseLeftMs];
  for (let renewal = 0; renewal < 3; renewal += 1) {
    ends.push(await beat());
    left.push((await shown(kitchen, card.id, lee)).leaseLeftMs);
  }
  assert.deepEqual(ends.map((end, index) => index === 0 || Date.parse(end) > Date.parse(ends[index - 1])), [true, true, true, true],
    "each heartbeat moves the lease's end on");
  assert.deepEqual(left, [LEASE_MS, LEASE_MS, LEASE_MS, LEASE_MS], "a whole lease from the round's start, and again at each heartbeat");
  assert.equal((await shown(kitchen, card.id, lee)).status, "running", "renewed at each heartbeat, it runs");

  // Stop ends the card at once; the turn in progress ends at the round's next heartbeat, not before.
  await chat.stopDiscussion(kitchen, card.id, as(kim));
  assert.equal(turns[0].options.signal.aborted, false, "Ada's turn runs on until the next heartbeat");
  await clock.advance(HEARTBEAT_MS);
  await drain();
  assert.equal(talkedOut, false, "Ada never talked out");
  assert.equal(turns[0].options.signal.aborted, true, "Ada's turn was stopped at that heartbeat");
  const body = await cardOf(card.id);
  assert.deepEqual([body.status, body.ended], ["ended", "stopped"]);
  assert.deepEqual(turns.map((turn) => turn.bot), ["Ada"], "Bo's turn never ran");
  assert.deepEqual(await said(kitchen), [], "the stopped turn posted nothing");
  const seats = await seatsOf(knex, kitchen);
  assert.equal(await knex("agent_runs").whereIn("conversation_id", seats.map((seat) => seat.id)).first(), undefined, "its runs are free");
});

test("a server that stops hands its round over: the turn in progress stops, another server carries the round on from that turn, and the card never reads as interrupted", async (context) => {
  const { knex, kim, ada, bo, turns, steer, as, chatOf, chat, propose, cardOf, drain, said, shown, discussions, other, firstTurn } =
    await setup(context, { notices: sharedNotices() });
  const kitchen = await chatOf([ada, bo]);
  const card = await propose(kitchen, kim, "Tiles or wood?");
  // On this server Ada's turn talks until something stops it; on the other, each bot makes its point, the first of them
  // telling the test the round is that server's now.
  let carried;
  const carriedOn = withinOrFail(new Promise((resolve) => { carried = resolve; }), "the other server carrying the handed-over round on");
  steer.script = (bot, _prompt, options, server) => {
    if (server === "A") return new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true }));
    carried();
    return `${bot.name}: a point.`;
  };
  const carrying = other.turns.discussions.startCarryingOn();
  context.after(() => carrying.drain());
  await chat.startDiscussion(kitchen, card.id, { rounds: 1 }, as(kim));
  await firstTurn();

  // Ada's turn here ends only when stopped: the drain returns once it has stopped it, never waiting it out.
  await discussions.startCarryingOn().drain();
  assert.equal(turns[0].options.signal.aborted, true, "handed over at once: the turn in progress was stopped");
  assert.notEqual((await shown(kitchen, card.id, kim)).status, "interrupted", "never interrupted");
  // The other server carries the round on when it hears of it: once its first turn has begun, the round is its
  // background work, which its drain waits for to the round's end.
  await carriedOn;
  await other.drain(10000);
  await drain(10000);
  assert.deepEqual(turns.map((turn) => [turn.server, turn.bot]), [["A", "Ada"], ["B", "Ada"], ["B", "Bo"]], "carried on from Ada's turn");
  const body = await cardOf(card.id);
  assert.deepEqual([body.status, body.round, body.handedOver ?? null], ["waiting", 1, null]);
  assert.deepEqual((await said(kitchen)).map((message) => message.text), ["Ada: a point.", "Bo: a point."]);
  const seats = await seatsOf(knex, kitchen);
  assert.equal(await knex("agent_runs").whereIn("conversation_id", seats.map((seat) => seat.id)).first(), undefined, "its runs are free");
});
