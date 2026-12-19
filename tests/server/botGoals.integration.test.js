import assert from "node:assert/strict";
import test from "node:test";
import { GOAL_LIMITS } from "@jskit-ai/agent-runtime/server";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { startChatTurns } from "../support/botDoubles.mjs";
import { testBot } from "../support/homes.mjs";
import { claimedWork, memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { toModelHistory } from "../../packages/bots/src/server/botAgent.js";

// Goal rounds (D-48, after DeepSeek Harness P3–P5), against the disposable test database, with
// scripted replies in place of the model: a bot that stops short is sent another round until it
// marks the goal complete; "blocked" needs real attempts; the cap ends it; only the person opens one, its request's
// mentions as names.

async function setup(context, reply, { onEvent = async () => {}, ...turnsOptions } = {}) {
  const knex = await connectTestDatabase();
  const userId = (await knex("users").orderBy("id").first())?.id;
  const bot = await testBot(knex, userId, { name: `Goal ${Date.now().toString(36)}` });
  context.after(async () => {
    await knex("bots").where({ id: bot.id }).del();
    await knex.destroy();
  });
  // Goal rounds run in the bots' system context, as a job for the goal's person, and read what it has spent from the meter.
  // What the chat's open pages hear is kept in `events`.
  const events = [];
  const notices = {
    publishEach: async (_channel, _people, event) => {
      events.push(event);
      await onEvent(event);
    }
  };
  const { turns: service, drain } = await startChatTurns(context, { reply, notices, ...turnsOptions });
  const as = (person) => memberOptions({ userId: person, homeId: bot.workspace_id });
  async function ask(text) {
    const sent = await service.chat.sendMessage(bot.conversation_id, { text, clientId: `g-${Date.now()}-${Math.random()}` }, as(userId));
    await service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
    await settle();
  }
  // Rounds run until none is due and no reply runs. A round due later (a retry while a reply runs, at its real length,
  // GOAL_LIMITS.retryMs) comes due on the goals' clock, which the test moves: their times (round_at and lease_until,
  // read against the database's now() by agent-runtime's claimDue) move back by the wait, with nothing running
  // meanwhile, as if that time had passed; 2 minutes of it in all.
  async function settle() {
    let moved = 0;
    for (let round = 0; round < 60; round += 1) {
      await drain(10000);
      await service.goals.runDue();
      const { due, ms } = await knex("agent_goals")
        .where({ bot_id: bot.id, status: "active" })
        .whereNotNull("round_at")
        .first(
          knex.raw("count(*)::int as due"),
          knex.raw("ceil(greatest(0, extract(epoch from min(greatest(round_at, coalesce(lease_until, round_at))) - now()) * 1000))::int as ms")
        );
      if (!due && !await knex("agent_runs").where({ bot_id: bot.id }).first()) break;
      if (moved + (ms || 0) > 120_000) break;
      moved += ms || 0;
      const back = knex.raw("make_interval(secs => ?)", [((ms || 0) + 1) / 1000]);
      await knex("agent_goals").where({ bot_id: bot.id }).update({
        round_at: knex.raw("round_at - ?", [back]),
        lease_until: knex.raw("lease_until - ?", [back])
      });
    }
  }
  return { knex, userId, bot, service, ask, settle, as, events };
}

const goalOf = (knex, bot) => knex("agent_goals").where({ bot_id: bot.id }).orderBy("id", "desc").first();
/** What the bot said in its chat, oldest first. */
const botTexts = async (knex, bot) => (await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" }).orderBy("id")).map((message) => message.body.text);
/** The newest line of its chat that says what happened (an event). */
const lastEvent = (knex, bot) => knex("messages").where({ conversation_id: bot.conversation_id, kind: "event" }).orderBy("id", "desc").first();

test("a bot that stops short gets another round and finishes the goal", async (context) => {
  const prompts = [];
  const { knex, bot, ask, events } = await setup(context, async (_bot, _history, tools, _state, prompt) => {
    prompts.push(prompt);
    if (!prompt) {
      await tools.createGoal.execute({ objective: "Make the report and check it." });
      return { text: "I'll start by reading the file.", transcript: [] };
    }
    assert.match(prompt, /<goal_round>/u);
    assert.match(prompt, /inspect them instead of assuming earlier narration/u);
    const done = await tools.updateGoal.execute({ action: "complete" });
    assert.match(done.note, /closing message/u);
    return { text: "The report is made and checked.", transcript: [] };
  });
  await ask("Make the report");
  const goal = await goalOf(knex, bot);
  assert.equal(goal.status, "complete");
  assert.equal(goal.rounds, 1, "one round was enough");
  assert.deepEqual(await botTexts(knex, bot), ["I'll start by reading the file.", "The report is made and checked."]);
  // The round's working events name the bot that's working, like a reply's (the chat's events, R9).
  const round = events.filter((event) => event.type === "working" && event.status === "Carrying on with the goal");
  assert.deepEqual(round.map((event) => [event.chatId, event.botId]), [[String(bot.conversation_id), String(bot.id)]]);
  assert.ok(events.filter((event) => event.type === "working").every((event) => event.botId === String(bot.id) && event.chatId));
});

test("blocked is refused before three rounds of real attempts, and taken at the third", async (context) => {
  const answers = [];
  const { knex, bot, ask } = await setup(context, async (_bot, _history, tools, _state, prompt) => {
    if (!prompt) await tools.createGoal.execute({ objective: "Do something hard." });
    else answers.push(await tools.updateGoal.execute({ action: "blocked", reason: "stuck" }));
    return { text: "Working on it.", transcript: [] };
  });
  await ask("Do the hard thing");
  assert.equal(answers[0].error, "blocked needs at least 3 rounds of real attempts; this is round 1. Keep working.", "round 1 can't give up");
  assert.equal(answers[1].error, "blocked needs at least 3 rounds of real attempts; this is round 2. Keep working.", "nor round 2");
  assert.equal(answers[2].status, "blocked", "round 3 can");
  const goal = await goalOf(knex, bot);
  assert.equal(goal.status, "blocked");
  assert.equal(goal.rounds, 3);
});

test("the round cap stops a goal that never completes", async (context) => {
  // A goal keeps the cap it opened with (agent_goals.max_rounds), GOAL_LIMITS.maxRounds: this one's is lowered to 3 once
  // it opens, so the cap is reached in 3 rounds rather than 24.
  let opened = null;
  const { knex, bot, ask } = await setup(context, async (_bot, _history, tools, _state, prompt) => {
    if (!prompt) {
      await tools.createGoal.execute({ objective: "Endless." });
      opened = (await goalOf(knex, bot)).max_rounds;
      await knex("agent_goals").where({ bot_id: bot.id }).update({ max_rounds: 3 });
    }
    return { text: "Still going.", transcript: [] };
  });
  await ask("Go");
  assert.equal(opened, GOAL_LIMITS.maxRounds, "it opened with the goals' cap");
  const goal = await goalOf(knex, bot);
  assert.equal(goal.status, "blocked");
  assert.equal(goal.rounds, 3);
  assert.equal(goal.reason, "Goal reached its limit of 3 rounds.");
  const line = await lastEvent(knex, bot);
  assert.equal(line.body.text, "Stopped working on the goal", "the person is told");
});

test("only the person's own turn opens a goal, and a quick answer needs none", async (context) => {
  const offered = [];
  const { knex, userId, bot, service, ask, settle } = await setup(context, async (_bot, _history, tools, _state, prompt) => {
    offered.push([prompt ? "routine" : "person", ["createGoal", "getGoal", "updateGoal"].filter((name) => name in tools)]);
    if (prompt) return { text: "Routine done.", transcript: [] };
    return { text: "Hi!", transcript: [] };
  });
  await ask("Hello");
  assert.equal(await goalOf(knex, bot), undefined, "nothing opened a goal");
  // The bot's routine in the same chat runs as the person's, yet it's no turn of theirs: it has no goal tools (D-48).
  const seat = await knex("chat_bots").where({ conversation_id: bot.conversation_id, bot_id: bot.id }).first();
  const [routine] = await knex("bot_routines").insert({
    workspace_id: bot.workspace_id, chat_bot_id: seat.id, made_by: userId, name: "Plant check", schedule: "Every day at 9:00 (UTC)",
    instructions: "Check the plants.", cron: "0 9 * * *", timezone: "UTC", next_run_at: knex.fn.now()
  }).returning("*");
  await service.runRoutine(claimedWork(routine));
  await settle();
  assert.deepEqual(offered, [["person", ["createGoal", "getGoal", "updateGoal"]], ["routine", []]], "the person's turn has the goal tools, the routine's none");
});

test("a reply that runs out of steps carries on by itself, without the person asking", async (context) => {
  const prompts = [];
  const { knex, bot, ask } = await setup(context, async (_bot, _history, tools, _state, prompt, options = {}) => {
    prompts.push({ prompt, carriesOn: options.carriesOn });
    if (!prompt) return { text: "I've read half the files; I'm carrying on by myself now.", transcript: [], unfinished: "I reached the most steps I take in one go" };
    await tools.updateGoal.execute({ action: "complete" });
    return { text: "All the files are done.", transcript: [] };
  });
  await ask("Tidy up all my files");
  const goal = await goalOf(knex, bot);
  assert.equal(goal.objective, "Finish what the person asked: Tidy up all my files", "a goal opened for the request");
  assert.equal(goal.status, "complete", "and its round finished the job");
  assert.equal(prompts[0].carriesOn, true, "the first reply was told it carries on by itself");
  assert.match(prompts[1].prompt, /<goal_round>/u, "carried on in a round, not by the person");
});

test("a reply out of time carries on in goal rounds, never sent back to redo its steps with none of them", async (context) => {
  const prompts = [];
  const { knex, bot, ask } = await setup(context, async (_bot, _history, tools, _state, prompt) => {
    prompts.push(prompt);
    if (!prompt) {
      const account = "I've made the School label and archived 40 notices; I'm carrying on by myself.";
      return { text: account, account, transcript: [], unfinished: "I ran out of time" };
    }
    await tools.updateGoal.execute({ action: "complete" });
    return { text: "All done.", transcript: [] };
  }, {
    // The final-reply check finds the account's claims unsupported, as a long run's cut record can.
    checkClaims: async (text) => (/archived 40/u.test(text) ? ["archived 40 notices"] : [])
  });
  await ask("Tidy my inbox");
  assert.equal((await goalOf(knex, bot)).status, "complete", "its goal's round finished the job");
  assert.equal(prompts.length, 2, "the person's reply, then the goal's round, and no second pass between them");
  assert.match(prompts[1], /<goal_round>/u, "carried on in a round");
});

test("a goal opened for a request reads its mentions as names, in the goal and the chat's line", async (context) => {
  const { knex, bot, ask } = await setup(context, async (_bot, _history, tools, _state, prompt) => {
    if (!prompt) return { text: "Carrying on by myself.", transcript: [], unfinished: "I reached the most steps I take in one go" };
    await tools.updateGoal.execute({ action: "complete" });
    return { text: "Done.", transcript: [] };
  });
  await ask(`<@bot:${bot.id}> tidy <@person:987654321>'s files`);
  const objective = `Finish what the person asked: @${bot.name} tidy @someone's files`;
  const set = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "event" }).whereRaw("body ->> 'detail' like 'Goal set:%'").first();
  assert.deepEqual([(await goalOf(knex, bot)).objective, set.body.detail], [objective, `Goal set: ${objective}`]);
});

test("a job stops at its cost limit and says so, its objective's own full stop not doubled", async (context) => {
  let goalBot = null;
  const { knex, userId, bot, ask } = await setup(context, async (_bot, _history, tools, _state, prompt) => {
    if (!prompt) {
      await tools.createGoal.execute({ objective: "A big job." });
      // What the job has cost so far in its chat, as the meter records it: half as much again as its limit, in
      // nanodollars.
      await knex("usage_events").insert({
        workspace_id: goalBot.workspace_id,
        created_at: new Date(),
        user_id: userId,
        bot_id: goalBot.id,
        chat_id: goalBot.conversation_id,
        chat_kind: "direct",
        kind: "premium",
        cost_nano: Math.round(GOAL_LIMITS.costUsd * 1.5 * 1e9)
      });
    }
    return { text: "Working on it.", transcript: [] };
  });
  goalBot = bot;
  await ask("Do the big job");
  const goal = await goalOf(knex, bot);
  assert.equal(goal.status, "blocked");
  assert.equal(goal.rounds, 0, "no round after the limit");
  assert.equal(goal.reason, `Goal reached its cost limit of $${GOAL_LIMITS.costUsd}.`);
  const line = await lastEvent(knex, bot);
  assert.equal(line.body.detail, `Stopped at the job's cost limit ($${GOAL_LIMITS.costUsd}) without finishing: A big job. Ask to carry on to continue.`);
  await knex("usage_events").where({ bot_id: bot.id }).del();
});

// A goal's cost limit counts the person's spend with its bot in the goal's chat alone (2026-12-12, D-48 amended): the
// same person's work with the same bot in another chat is that chat's.
test("a job's cost limit leaves out what the person spent with its bot in another chat", async (context) => {
  let goalBot = null;
  let other = null;
  const { knex, userId, bot, ask } = await setup(context, async (_bot, _history, tools, _state, prompt) => {
    if (!prompt) {
      await tools.createGoal.execute({ objective: "A big job." });
      // Twice the limit, spent by the same person with the same bot in another chat of theirs.
      await knex("usage_events").insert({
        workspace_id: goalBot.workspace_id,
        created_at: new Date(),
        user_id: userId,
        bot_id: goalBot.id,
        chat_id: other,
        chat_kind: "room",
        kind: "premium",
        cost_nano: Math.round(GOAL_LIMITS.costUsd * 2 * 1e9)
      });
      return { text: "Working on it.", transcript: [] };
    }
    await tools.updateGoal.execute({ action: "complete" });
    return { text: "The big job is done.", transcript: [] };
  });
  goalBot = bot;
  other = (await seedChat(knex, { homeId: bot.workspace_id, people: [userId], bots: [bot.id] })).id;
  await ask("Do the big job");

  const goal = await goalOf(knex, bot);
  assert.deepEqual([goal.status, goal.rounds], ["complete", 1], "its round ran, and finished the job");
  assert.deepEqual(await botTexts(knex, bot), ["Working on it.", "The big job is done."]);
  await knex("usage_events").where({ bot_id: bot.id }).del();
});

// A question card (ask_with_options) is the bot's question, and the pick on it the person's reply (a cheap model's run,
// 30 Nov): its goal's rounds went on while the card was open, guessing and building, and the pick, made while a round
// ran, never reached the bot, which asked again. Now a goal waits while its bot's own question is open, and the pick
// starts the bot's reply, which reads it as the person's answer; the goal carries on after it.
test("a goal waits while its bot's question card is open, and the pick on the card is the person's reply", async (context) => {
  const calls = [];
  const { knex, bot, userId, service, ask, settle, as } = await setup(context, async (seat, history, tools, _state, prompt) => {
    calls.push({ prompt, history: toModelHistory(history, { botId: String(seat.id) }) });
    if (calls.length === 1) {
      await tools.createGoal.execute({ objective: "Build the Pantry List app." });
      await tools.askWithOptions.execute({ question: "Which would you like?", options: ["Share the Shopping list", "Its own separate list"] });
      return { text: "Before I build it: which would you like?", transcript: [] };
    }
    if (!prompt) return { text: "Its own list it is: I'm building it now.", transcript: [] };
    await tools.updateGoal.execute({ action: "complete" });
    return { text: "Pantry List is built, with its own list.", transcript: [] };
  });
  await ask("I want an app for our groceries, called Pantry List");
  assert.equal(calls.length, 1, "no round ran while the question was open");
  assert.equal((await goalOf(knex, bot)).rounds, 0);

  const card = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "choice" }).first();
  await service.chat.answerChoice(bot.conversation_id, card.id, { selected: ["Its own separate list"] }, as(userId));
  await service.chat.reply(bot.conversation_id, { afterCard: true }, undefined, as(userId));
  await settle();
  assert.equal(calls[1].prompt, "", "the pick starts the bot's own reply");
  assert.deepEqual(calls[1].history.slice(-2), [
    { role: "assistant", content: "Which would you like?" },
    { role: "user", content: "Its own separate list" }
  ]);
  const goal = await goalOf(knex, bot);
  assert.deepEqual([goal.status, goal.rounds], ["complete", 1], "the goal carried on after the answer");
  assert.deepEqual(await botTexts(knex, bot), ["Before I build it: which would you like?", "Its own list it is: I'm building it now.", "Pantry List is built, with its own list."]);
});

test("a pick made while the reply that asked is still finishing is answered once it ends", async (context) => {
  const calls = [];
  let picked = false;
  const kit = {};
  const { knex, bot, userId, service, ask, as } = await setup(context, async (seat, history, tools) => {
    calls.push(toModelHistory(history, { botId: String(seat.id) }));
    if (calls.length > 1) return { text: "Its own list it is.", transcript: [] };
    await tools.askWithOptions.execute({ question: "Which would you like?", options: ["Share the Shopping list", "Its own separate list"] });
    return { text: "Which would you like?", transcript: [] };
  }, {
    // The chat hears of the card while the reply still holds the bot's run: the person picks then, and the page asks for
    // the bot's reply, which finds the bot busy.
    onEvent: async (event) => {
      if (picked || event.type !== "messages" || !kit.knex) return;
      const card = await kit.knex("messages").where({ conversation_id: kit.bot.conversation_id, kind: "choice" }).first();
      if (!card) return;
      picked = true;
      await kit.service.chat.answerChoice(kit.bot.conversation_id, card.id, { selected: ["Its own separate list"] }, kit.as(kit.userId));
      assert.deepEqual(await kit.service.chat.reply(kit.bot.conversation_id, { afterCard: true }, undefined, kit.as(kit.userId)), { pending: true });
    }
  });
  Object.assign(kit, { knex, bot, userId, service, as });
  await ask("I want an app for our groceries, called Pantry List");
  assert.ok(picked, "the person picked while the reply still ran");
  assert.equal(calls.length, 2, "the pick got the bot's reply");
  assert.deepEqual(calls[1].slice(-2), [{ role: "assistant", content: "Which would you like?" }, { role: "user", content: "Its own separate list" }]);
});
