import assert from "node:assert/strict";
import test, { after } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { createMeter, currentWork } from "../../packages/account/src/server/meter.js";
import { generateReply } from "../../packages/bots/src/server/botAgent.js";
import { queriesDuring } from "../support/queryCount.mjs";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { FREE_RECORDER, botsOf, homeOfPeople, startChatTurns, startChatTurnsOnce } from "../support/botDoubles.mjs";
import { BOT_TALK_LIMIT } from "../../packages/bots/src/server/botTalk.js";
import { memberOptions } from "../support/botRecords.mjs";
import { withinOrFail } from "../support/within.mjs";

// Bots join in when useful (D-115, D-129), against the disposable test database, each test in a home of its own. In a
// chat of several people with the chat's switch on, every live bot reads every person's message, one after another in
// the chat's order: a bot the message calls answers it and can't pass; any other first decides, in a call of its own
// with no tools (here a stand-in model that answers what the test says and records what it read, and for whom), and
// only on REPLY takes a turn, which may still PASS; nothing of a bot that passed is posted or shown, and no judge is
// asked. Off, it's as before: only a bot that is called answers, and nothing else calls the model. New chats start on
// (no test runs the migration that turned it on for every chat made before: no test migrates). A paused home decides
// nothing; the statements don't grow with the chat; a decision costs a fraction of a turn.

// The connection and the bots' parts, started once for the file (startChatTurnsOnce); each test's own turns, stand-in
// model and home are made on them.
const shared = await startChatTurnsOnce();
after(() => shared.stop());

const MANAGE = ["workspace.settings.update"];
// A bot's decision (joiningIn.js), and D-115's one-bot judge, which D-129 removed, by their instructions' first words.
const DECIDING = "You decide whether you reply to a message in a chat that several people share.";
const JUDGING = "You decide whether one of the bots in a shared conversation";

/**
 * One model call as the stand-in got it: its instructions, what it read, its tools, its options, whose work it ran in,
 * and its size in tokens as the agent loop counts them (4 characters each, of the prompt and the tools).
 */
function callOf(options, meter) {
  const system = options.prompt.filter((message) => message.role === "system").map((message) => message.content).join("\n");
  const user = options.prompt.filter((message) => message.role === "user")
    .flatMap((message) => (typeof message.content === "string" ? [{ text: message.content }] : message.content))
    .map((part) => part.text || "").join("\n");
  const tools = options.tools ?? [];
  return {
    system,
    user,
    tools,
    maxOutputTokens: options.maxOutputTokens,
    providerOptions: options.providerOptions,
    who: meter.currentMeter(),
    work: currentWork(),
    tokens: Math.ceil(JSON.stringify({ prompt: options.prompt, tools }).length / 4)
  };
}

/**
 * A home of Pat (its owner), Kim and Lee, with Pat's bots Studio and Chorus, and the stand-in model, which keeps every
 * call by its kind (`calls.decisions`, each with the bot deciding; `calls.judged`; `calls.turns`, a turn's own model
 * calls when `realTurns` runs generateReply itself). The test steers each bot's decision (`steer.decide(name, read)`:
 * "REPLY", "PASS", other words, or an Error to fail) and its words in a turn (`steer.reply(bot, prompt)`, which may
 * wait; "PASS" stays quiet only in a turn that may pass, as generateReply has it). `turns` is each turn the stand-in
 * reply ran, `news` every event sent to open pages.
 */
async function setup(context, { realTurns = false } = {}) {
  const meter = { ...createMeter({ recorder: FREE_RECORDER }), pausedMessage: async () => null };
  const calls = { decisions: [], judged: [], turns: [] };
  const steer = { decide: () => "PASS", reply: async (bot) => `${bot.name} here.`, turnText: () => "Noted." };
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      const call = callOf(options, meter);
      let text;
      if (call.system.startsWith(DECIDING)) {
        const bot = /^You are (.+?), one of the bots in it\./u.exec(call.user)?.[1];
        calls.decisions.push({ ...call, bot });
        const answer = await steer.decide(bot, call.user);
        if (answer instanceof Error) throw answer;
        text = answer;
      } else if (call.system.startsWith(JUDGING)) {
        calls.judged.push(call);
        text = "{\"bot\": null}";
      } else {
        calls.turns.push(call);
        text = steer.turnText(call);
      }
      return {
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: []
      };
    }
  });
  const turns = [];
  const news = [];
  const kit = await startChatTurns(context, {
    shared,
    meter,
    model,
    notices: { publishEach: async (_topic, _people, event) => news.push(event) },
    reply: realTurns
      ? (...args) => generateReply(...args)
      : async (bot, _timeline, _tools, _state, prompt, options) => {
        turns.push({ bot: bot.name, prompt, mayPass: Boolean(options.followUp), who: meter.currentMeter(), work: currentWork() });
        const text = await steer.reply(bot, prompt);
        return text === "PASS" && options.followUp ? { text: "", transcript: [], passed: true } : { text, transcript: [] };
      }
  });
  const { homeId, people: [pat, kim, lee] } = await homeOfPeople(kit, ["Pat", "Kim", "Lee"]);
  const [studio, chorus] = await botsOf(kit, homeId, pat, ["Studio", "Chorus"]);
  const owner = memberOptions({ userId: pat, homeId, role: "owner", permissions: MANAGE });
  const as = (person) => (person === pat ? owner : kit.as(person, homeId));
  const chatOf = async (people, extra = {}) => (await seedChat(kit.knex, { homeId, people, bots: [studio, chorus], botsJoinIn: true, ...extra })).id;
  /** `person` says `text` (with `extra` such as replyTo); the message sent. */
  const send = async (chatId, person, text, extra = {}) => (await kit.turns.chat.sendMessage(chatId, { text, ...extra }, as(person))).messages.at(-1);
  /** The page asks for the reply, and the background work finishes; the bots' texts the chat has after the message. */
  async function ask(chatId, person, afterMessageId) {
    await kit.turns.chat.reply(chatId, { afterMessageId }, undefined, as(person));
    await kit.drain();
    return (await botTexts(chatId, afterMessageId)).map((message) => message.body.text);
  }
  const say = async (chatId, person, text, extra) => ask(chatId, person, (await send(chatId, person, text, extra)).id);
  /** A chat's bot text messages after a message id, oldest first. */
  const botTexts = (chatId, after = 0) => kit.knex("messages").where({ conversation_id: chatId, role: "bot", kind: "text" }).andWhere("id", ">", after).orderBy("id");
  /** Every message a bot wrote in a chat, of any kind. */
  const writtenBy = (chatId, botId) => kit.knex("messages").where({ conversation_id: chatId, author_bot_id: botId });
  const reply = kit.turns.chat.reply;
  /** The turns taken since the `from`th, each as [bot, whether it may pass]. */
  const turnsSince = (from) => turns.slice(from).map((turn) => [turn.bot, turn.mayPass]);
  /** The bots that decided since the `from`th decision, in order. */
  const decidedSince = (from) => calls.decisions.slice(from).map((decision) => decision.bot);
  /** A chat's own setting, as its row keeps it. */
  const joinsIn = async (chatId) => (await kit.knex("conversations").where({ id: chatId }).first()).bots_join_in;
  return {
    ...kit, meter, model, calls, steer, turns, news, homeId, pat, kim, lee, studio, chorus, owner, as, chatOf, send, ask, say, reply, botTexts, writtenBy,
    turnsSince, decidedSince, joinsIn
  };
}

test("on, another person's answer that names no bot reaches the bot whose question it answers, which reads it and carries on", async (context) => {
  const { pat, kim, calls, steer, turns, chatOf, say } = await setup(context);
  const chat = await chatOf([pat, kim]);
  steer.reply = async (bot) => (bot.name === "Studio" ? "Question 4 of 6. What must never appear on the poster? Tell me which of those is wrong." : "Chorus here.");
  // Studio replies when what it reads answers its own question; Chorus has nothing to add.
  steer.decide = (bot, read) => (bot === "Studio" && /\[Studio \(you\)\]: Question 4 of 6/u.test(read) ? "REPLY" : "PASS");
  assert.deepEqual(await say(chat, pat, "Studio, run me through the poster questionnaire"), [
    "Question 4 of 6. What must never appear on the poster? Tell me which of those is wrong."
  ]);
  assert.deepEqual(turns.map((turn) => [turn.bot, turn.mayPass]), [["Studio", false]], "Studio, called by name, answers and can't pass");

  // Kim answers it: Studio answered Pat, not Kim, so Studio decides on it (Pat carrying on is answered without deciding).
  steer.reply = async (bot) => `Question 5 of 6, from ${bot.name}.`;
  const answered = await say(chat, kim, "There is no real requirement about this one");
  assert.deepEqual(answered, ["Question 5 of 6, from Studio."], "Studio carries on its questionnaire without being named");
  assert.deepEqual(turns.slice(1).map((turn) => [turn.bot, turn.mayPass]), [["Studio", true]], "in a turn that may still pass");
  assert.match(turns[1].prompt, /^\(Nobody called you by name in it: you read it and chose to reply\..*reply with exactly PASS\.\)$/su);
  assert.equal(turns[1].who.userId, kim, "for Kim, who wrote it");

  const decided = calls.decisions.filter((decision) => decision.bot === "Studio").at(-1);
  assert.deepEqual(decided.tools, [], "it decided with no tools");
  assert.match(decided.user, /\[Studio \(you\)\]: Question 4 of 6\. What must never appear on the poster\?/u, "reading its own question");
  assert.match(decided.user, />> \[Kim\]: There is no real requirement about this one$/u, "and the message it decides on, last");
  assert.equal(calls.judged.length, 0, "no judge");
});

test("on, a person carrying on with the bot that last answered them is answered by it, decided in code, however many messages in a row", async (context) => {
  const { pat, kim, calls, steer, turns, chatOf, send, say } = await setup(context);
  const chat = await chatOf([pat, kim]);
  // A decision that passes on everything, as the room's model did: the bot Pat talks with answers her all the same.
  steer.decide = () => "PASS";
  steer.reply = async (bot) => `${bot.name}: noted.`;
  assert.deepEqual(await say(chat, pat, "Chorus, help me plan the festival poster"), ["Chorus: noted."]);
  // Two messages in a row, then the page asks for the reply.
  await send(chat, pat, "The festival is in June");
  assert.deepEqual(await say(chat, pat, "and it's outdoors"), ["Chorus: noted."]);
  assert.deepEqual(await say(chat, pat, "Use the green from last year"), ["Chorus: noted."]);
  assert.deepEqual(await say(chat, pat, "Are you allowed to do all of this for me? Don't do it, I am just asking"), ["Chorus: noted."],
    "her fourth unnamed message in a row is answered");
  assert.deepEqual(turns.map((turn) => [turn.bot, turn.mayPass, turn.who.userId, turn.prompt]), Array(4).fill(["Chorus", false, pat, ""]),
    "Chorus answers each, in a turn that can't pass, as when it's called");
  assert.deepEqual(calls.decisions.map((decision) => decision.bot), ["Studio", "Studio", "Studio"],
    "Studio decides on each carried on, not on the one calling Chorus (D-193); Chorus never decides");
});

test("on, a message after another person spoke, or one turning to someone else, still goes to the decision", async (context) => {
  const { knex, pat, kim, studio, calls, steer, turns, chatOf, say, turnsSince, decidedSince } = await setup(context);
  const chat = await chatOf([pat, kim]);
  steer.decide = () => "PASS";
  assert.deepEqual(await say(chat, pat, "Chorus, help me plan the poster"), ["Chorus here."]);

  let [at, decided] = [turns.length, calls.decisions.length];
  assert.deepEqual(await say(chat, kim, "Looks good to me"), [], "Chorus answered Pat, not Kim");
  assert.deepEqual([turnsSince(at), decidedSince(decided)], [[], ["Studio", "Chorus"]], "both bots decide on Kim's");
  [at, decided] = [turns.length, calls.decisions.length];
  assert.deepEqual(await say(chat, pat, "Shall we start?"), [], "Kim spoke since Chorus answered Pat");
  assert.deepEqual([turnsSince(at), decidedSince(decided)], [[], ["Studio", "Chorus"]]);

  assert.deepEqual(await say(chat, pat, "Chorus, go on then"), ["Chorus here."]);
  const kimSaid = await knex("messages").where({ conversation_id: chat, author_user_id: kim }).first();
  for (const [text, extra, why] of [
    ["Kim, what do you think?", {}, "naming Kim"],
    ["What do you think, kim?", {}, "naming Kim, in any case"],
    [`<@person:${kim}> what do you think?`, {}, "@-mentioning Kim"],
    ["What do you think?", { replyTo: { id: String(kimSaid.id) } }, "replying to Kim's message"]
  ]) {
    [at, decided] = [turns.length, calls.decisions.length];
    assert.deepEqual(await say(chat, pat, text, extra), [], why);
    assert.deepEqual([turnsSince(at), decidedSince(decided)], [[], ["Studio", "Chorus"]], `${why}: both decide`);
  }
  // Having turned to Kim, an unnamed message isn't Chorus's to answer either.
  [at, decided] = [turns.length, calls.decisions.length];
  assert.deepEqual(await say(chat, pat, "Anyway"), []);
  assert.deepEqual([turnsSince(at), decidedSince(decided)], [[], ["Studio", "Chorus"]], "after turning to Kim");

  // Naming another bot calls that one alone; the bot she talked with stays out (D-193).
  assert.deepEqual(await say(chat, pat, "Chorus, one more thing"), ["Chorus here."]);
  [at, decided] = [turns.length, calls.decisions.length];
  assert.deepEqual(await say(chat, pat, "Studio, what do you think?"), ["Studio here."]);
  assert.deepEqual([turnsSince(at), decidedSince(decided)], [[["Studio", false]], []]);
  assert.equal(String((await knex("messages").where({ conversation_id: chat, role: "bot" }).orderBy("id", "desc").first()).author_bot_id), studio);
});

test("on, a failed decision is logged, and never silences the bot a person is carrying on with", async (context) => {
  const warn = context.mock.method(console, "warn", () => {});
  const { pat, kim, studio, calls, steer, turns, chatOf, say } = await setup(context);
  const chat = await chatOf([pat, kim]);
  steer.decide = () => new Error("The provider is down");
  assert.deepEqual(await say(chat, pat, "Chorus, plan the poster"), ["Chorus here."]);
  assert.deepEqual(await say(chat, pat, "Make it green"), ["Chorus here."], "Chorus answers, whatever the decisions do");
  assert.deepEqual(turns.map((turn) => [turn.bot, turn.mayPass]), [["Chorus", false], ["Chorus", false]]);
  assert.deepEqual(calls.decisions.map((decision) => decision.bot), ["Studio"], "not on the message calling Chorus (D-193)");
  const lines = warn.mock.calls.map((call) => String(call.arguments[0])).filter((line) => line.includes("stayed quiet"));
  assert.deepEqual(lines, [`Bot ${studio} stayed quiet in chat ${chat}: its decision failed: The provider is down`]);
});

test("on, in a room of four bots, carrying on picks only the one bot that last answered the person; the other three decide as before", async (context) => {
  const { knex, homeId, pat, kim, studio, chorus, calls, steer, turns, send, ask, say, turnsSince, decidedSince } = await setup(context);
  const [atlas, bramble] = await botsOf({ knex }, homeId, pat, ["Atlas", "Bramble"]);
  const { id: chat } = await seedChat(knex, { homeId, people: [pat, kim], bots: [studio, chorus, atlas, bramble], botsJoinIn: true });
  steer.decide = () => "PASS";
  assert.deepEqual(await say(chat, pat, "Atlas, draft the programme"), ["Atlas here."]);

  let [at, decided] = [turns.length, calls.decisions.length];
  const asked = await send(chat, pat, "Put the concerts first");
  assert.deepEqual(await ask(chat, pat, asked.id), ["Atlas here."], "Atlas alone, and no other reply");
  assert.deepEqual(turnsSince(at), [["Atlas", false]]);
  assert.deepEqual(decidedSince(decided), ["Studio", "Chorus", "Bramble"], "the other three decide, in the chat's order");

  // One that decides to join in still does, beside it; then it's the one that last answered Pat.
  steer.decide = (bot) => (bot === "Bramble" ? "REPLY" : "PASS");
  [at, decided] = [turns.length, calls.decisions.length];
  assert.deepEqual(await say(chat, pat, "And the food stalls?"), ["Atlas here.", "Bramble here."]);
  assert.deepEqual(turnsSince(at), [["Atlas", false], ["Bramble", true]]);
  assert.deepEqual(decidedSince(decided), ["Studio", "Chorus", "Bramble"]);
  steer.decide = () => "PASS";
  [at, decided] = [turns.length, calls.decisions.length];
  assert.deepEqual(await say(chat, pat, "Thanks, go on"), ["Bramble here."], "only the latest to answer her");
  assert.deepEqual(turnsSince(at), [["Bramble", false]]);
  assert.deepEqual(decidedSince(decided), ["Studio", "Chorus", "Atlas"]);
});

test("on, a bot's message never carries a conversation on: bots answer each other only by mention, within the back-and-forth limit", async (context) => {
  const { knex, pat, kim, chorus, studio, steer, turns, chatOf, send, ask, say, turnsSince } = await setup(context);
  const chat = await chatOf([pat, kim]);
  steer.decide = () => "PASS";
  assert.deepEqual(await say(chat, pat, "Studio, plan the picnic"), ["Studio here."]);

  // Pat carries on with Studio, whose reply asks Chorus; Chorus answers it, and nothing answers Chorus, which names no one.
  steer.reply = async (bot) => (bot.name === "Studio" ? "@Chorus, which drinks?" : "Lemonade.");
  let at = turns.length;
  assert.deepEqual(await say(chat, pat, "Who brings the drinks?"), [`<@bot:${chorus}>, which drinks?`, "Lemonade."]);
  assert.deepEqual(turnsSince(at), [["Studio", false], ["Chorus", true]], "Chorus answers Studio's mention as before, and may pass");

  // Pat's next is Studio's again: the bot that last answered her, not Chorus, which answered a bot.
  steer.reply = async (bot) => `${bot.name} here.`;
  at = turns.length;
  assert.deepEqual(await say(chat, pat, "Fine"), ["Studio here."]);
  assert.deepEqual(turnsSince(at), [["Studio", false]]);

  // Bots asking each other stop at the limit, as before: 5 replies between them, then the plain line, once.
  steer.reply = async (bot) => (bot.name === "Studio" ? "@Chorus, what about drinks?" : "Lemonade. @Studio, shall we add cake?");
  at = turns.length;
  const asked = await send(chat, pat, "Anything else?");
  await ask(chat, pat, asked.id);
  assert.deepEqual(turnsSince(at).map(([bot]) => bot), ["Studio", "Chorus", "Studio", "Chorus", "Studio", "Chorus"]);
  const lines = await knex("messages").where({ conversation_id: chat, role: "bot", kind: "text" }).andWhere("id", ">", asked.id).orderBy("id");
  assert.equal(lines.filter((line) => line.body.answersBot).length, BOT_TALK_LIMIT);
  assert.deepEqual([String(lines.at(-1).author_bot_id), lines.at(-1).body.text], [studio, "We need you to go on: shall we add cake?"]);
  assert.equal(lines.filter((line) => line.body.handBack).length, 1, "said once, and nothing answers it");
});

test("on, every bot reads a message in turn, after the ones before it spoke; one with nothing to add passes, and nothing of it shows", async (context) => {
  const { kim, pat, chorus, calls, steer, turns, news, chatOf, say, writtenBy } = await setup(context);
  const chat = await chatOf([pat, kim]);
  steer.decide = (bot) => (bot === "Studio" ? "REPLY" : "PASS");
  assert.deepEqual(await say(chat, kim, "What colours does the logo use?"), ["Studio here."]);
  assert.deepEqual(calls.decisions.map((decision) => decision.bot), ["Studio", "Chorus"], "each bot decides, in the chat's order");
  assert.match(calls.decisions[1].user, />> \[Kim\]: What colours does the logo use\?\n\[Studio\]: Studio here\.$/u, "Chorus read Studio's reply to it");
  assert.deepEqual(turns.map((turn) => [turn.bot, turn.who.userId]), [["Studio", kim]], "only Studio took a turn, for Kim");
  assert.deepEqual(await writtenBy(chat, chorus), [], "nothing of Chorus in the chat");
  assert.ok(!news.some((event) => event.type === "working" && event.botId === chorus), "nor was Chorus shown working");

  // A bot that chose to reply and then, in its turn, finds nothing to add passes there: nothing is posted either. Kim
  // carries on with Studio, which answered her, so Studio answers without deciding.
  steer.decide = () => "REPLY";
  steer.reply = async (bot) => (bot.name === "Chorus" ? "PASS" : "Studio here again.");
  assert.deepEqual(await say(chat, kim, "Thanks, and which font?"), ["Studio here again."]);
  assert.deepEqual(turns.slice(1).map((turn) => [turn.bot, turn.mayPass]), [["Studio", false], ["Chorus", true]]);
  assert.deepEqual(await writtenBy(chat, chorus), [], "Chorus' PASS posted nothing");
});

test("on, people chatting: every bot reads it and passes, nothing is posted or shown, and no judge is asked", async (context) => {
  const { knex, homeId, pat, kim, studio, chorus, calls, turns, news, chatOf, say, botTexts } = await setup(context);
  const chat = await chatOf([pat, kim]);
  news.length = 0;
  assert.deepEqual(await say(chat, kim, "Pat, lunch at one?"), []);
  assert.deepEqual(calls.decisions.map((decision) => decision.bot), ["Studio", "Chorus"], "every bot read it");
  assert.equal(turns.length, 0, "no turn");
  assert.equal(calls.judged.length, 0, "no judge");
  assert.deepEqual(await botTexts(chat), []);
  assert.ok(!news.some((event) => event.type === "working"), "no bot was shown working");

  // Each decision is one call of that bot's own: Kim's chat work for it, no tools, a word or two out, no reasoning.
  const [first, second] = calls.decisions;
  // In the chat, in the turn of Kim's message, as joining in (D-73).
  const asked = String((await knex("messages").where({ conversation_id: chat, role: "user" }).orderBy("id", "desc").first("id")).id);
  const place = { chatId: String(chat), chatKind: "room", appId: null, turnId: asked, purpose: "joining_in" };
  assert.deepEqual(first.who, { userId: kim, botId: studio, workspaceId: homeId, ...place, work: "chat" });
  assert.deepEqual(second.who, { userId: kim, botId: chorus, workspaceId: homeId, ...place, work: "chat" });
  assert.deepEqual(first.tools, []);
  assert.equal(first.maxOutputTokens, 10, "a word out");
  assert.equal(first.providerOptions?.deepseek?.thinking?.type, "disabled", "without reasoning");
  assert.match(first.system, /^You decide whether you reply to a message in a chat that several people share\.\nThe first message says which of its bots you are, and your job\.\n/u);
  assert.match(first.system, /Above all, reply when the message answers a question you asked/u);
  assert.match(first.system, /Answer with one word: REPLY or PASS\.$/u);
  assert.deepEqual(first.user.split("\n"), [
    "You are Studio, one of the bots in it. Your job: An all-round helper with no particular job, for whatever you ask.",
    "",
    "The conversation, oldest first. Decide on the message marked \">>\"; anything after it was said since.",
    ">> [Kim]: Pat, lunch at one?"
  ]);

  // The runs a decision claimed are let go: a call straight after is answered.
  assert.deepEqual(await say(chat, kim, "Studio, are you still there?"), ["Studio here."]);
});

test("on, a bot that is called answers and can't pass, by name, @-mention, reply or everyone; the others stay out (D-193)", async (context) => {
  const { knex, pat, kim, studio, chorus, calls, turns, chatOf, say, decidedSince } = await setup(context);
  const chat = await chatOf([pat, kim]);
  /** The turns since the `from`th, each as [bot, whether it may pass, the prompt it took]. */
  const promptedSince = (from) => turns.slice(from).map((turn) => [turn.bot, turn.mayPass, turn.prompt]);

  let [at, decided] = [turns.length, calls.decisions.length];
  await say(chat, kim, "chorus, anything to add?");
  assert.deepEqual(promptedSince(at), [["Chorus", false, ""]], "named as a word, in any case: Chorus' turn may not pass");
  assert.deepEqual(decidedSince(decided), [], "Studio, not called, stays out: the message is Chorus'");

  [at, decided] = [turns.length, calls.decisions.length];
  await say(chat, pat, `Could <@bot:${studio}> check the sketch?`);
  assert.deepEqual(promptedSince(at), [["Studio", false, ""]], "@-mentioned");
  assert.deepEqual(decidedSince(decided), []);

  [at, decided] = [turns.length, calls.decisions.length];
  const chorusSaid = await knex("messages").where({ conversation_id: chat, author_bot_id: chorus }).orderBy("id").first();
  await say(chat, kim, "and for Saturday?", { replyTo: { id: String(chorusSaid.id) } });
  assert.deepEqual(promptedSince(at), [["Chorus", false, ""]], "replied to");
  assert.deepEqual(decidedSince(decided), []);

  [at, decided] = [turns.length, calls.decisions.length];
  await say(chat, pat, "<@everyone> morning");
  assert.deepEqual(promptedSince(at), [["Studio", false, ""], ["Chorus", false, ""]], "everyone: every bot answers");
  assert.deepEqual(decidedSince(decided), [], "and none decides");
  assert.equal(calls.judged.length, 0);
});

test("off, only a bot that is called answers, and nothing calls the model while no bot is awake; alone, every bot answers", async (context) => {
  const { knex, pat, kim, studio, calls, turns, steer, chatOf, say } = await setup(context);
  const off = await chatOf([pat, kim], { botsJoinIn: false });
  steer.decide = () => "REPLY";
  /** The turns since the `from`th, each as [bot, whether it may pass, the prompt it took]. */
  const promptedSince = (from) => turns.slice(from).map((turn) => [turn.bot, turn.mayPass, turn.prompt]);

  assert.deepEqual(await say(off, kim, "Does anyone know a good plumber?"), [], "a message that calls no bot is left to the people");
  assert.deepEqual(await say(off, pat, "There is no real requirement about this one"), []);
  assert.equal(turns.length, 0);
  assert.equal(calls.decisions.length, 0, "no bot is awake: none decided anything");
  // A bot a call wakes listens for 30 minutes after its reply (D-174): here it decides on each later message, and passes.
  steer.decide = () => "PASS";

  let at = turns.length;
  assert.deepEqual(await say(off, kim, "Chorus, does anyone know a good plumber?"), ["Chorus here."]);
  assert.deepEqual(promptedSince(at), [["Chorus", false, ""]], "named: that bot alone, which can't pass");
  at = turns.length;
  await say(off, pat, `Could <@bot:${studio}> check the sketch?`);
  assert.deepEqual(promptedSince(at), [["Studio", false, ""]], "@-mentioned");
  at = turns.length;
  const studioSaid = await knex("messages").where({ conversation_id: off, author_bot_id: studio }).orderBy("id").first();
  await say(off, kim, "and for Saturday?", { replyTo: { id: String(studioSaid.id) } });
  assert.deepEqual(promptedSince(at), [["Studio", false, ""]], "replied to");
  at = turns.length;
  await say(off, kim, "<@everyone> we're done here");
  assert.deepEqual(promptedSince(at), [["Studio", false, ""], ["Chorus", false, ""]], "everyone");

  for (const joinIn of [false, true]) {
    const alone = await chatOf([pat], { botsJoinIn: joinIn });
    at = turns.length;
    assert.deepEqual(await say(alone, pat, "Does anyone know a good plumber?"), ["Studio here.", "Chorus here."], `alone, ${joinIn ? "on" : "off"}: every bot (R3)`);
    assert.deepEqual(promptedSince(at), [["Studio", false, ""], ["Chorus", false, ""]], "none of which may pass");
  }
  assert.deepEqual(calls.decisions.map((call) => call.bot), [], "awake Chorus stays out of messages calling Studio (D-193)");
  assert.equal(calls.judged.length, 0, "no judge");
});

test("off, a bot that answered a person listens as if on for 30 minutes after its reply, then sleeps until called (D-174)", async (context) => {
  const { knex, pat, kim, studio, calls, turns, steer, chatOf, say, turnsSince } = await setup(context);
  const off = await chatOf([pat, kim], { botsJoinIn: false });
  /** Studio's replies in the chat, written `minutes` ago. */
  const studioRepliedAgo = (minutes) => knex("messages").where({ conversation_id: off, author_bot_id: studio, role: "bot" })
    .update({ created_at: knex.raw("now() - ?::interval", [`${minutes} minutes`]) });

  assert.deepEqual(await say(off, pat, `<@bot:${studio}> can you plan the poster?`), ["Studio here."]);
  let at = turns.length;
  assert.deepEqual(await say(off, pat, "and for Saturday?"), ["Studio here."], "Pat carrying on with Studio: answered, without deciding");
  assert.deepEqual(turnsSince(at), [["Studio", false]]);
  assert.equal(calls.decisions.length, 0);

  at = turns.length;
  steer.decide = (bot) => (bot === "Studio" ? "REPLY" : "PASS");
  assert.deepEqual(await say(off, kim, "Does the poster need a date?"), ["Studio here."], "Kim's message: Studio, awake, decides and replies");
  assert.deepEqual(calls.decisions.map((call) => call.bot), ["Studio"], "Chorus, never called, sleeps and decides nothing");
  assert.deepEqual(turnsSince(at), [["Studio", true]]);

  await studioRepliedAgo(31);
  at = turns.length;
  const decided = calls.decisions.length;
  assert.deepEqual(await say(off, pat, "and for Sunday?"), [], "31 minutes after its reply Studio sleeps: nobody answers");
  assert.equal(calls.decisions.length, decided, "and nothing decides");
  assert.deepEqual(await say(off, pat, `<@bot:${studio}> and for Sunday?`), ["Studio here."], "a call wakes it again");
  assert.deepEqual(await say(off, pat, "and Monday?"), ["Studio here."], "and it listens again");

  await studioRepliedAgo(29);
  assert.deepEqual(await say(off, pat, "and Tuesday?"), ["Studio here."], "29 minutes after its reply it's still awake");
});

test("on, a paused home decides nothing: a message that calls no bot gets nothing, a call the paused line as before", async (context) => {
  const { meter, pat, kim, calls, turns, chatOf, send, ask, knex } = await setup(context);
  const chat = await chatOf([pat, kim]);
  meter.pausedMessage = async () => "This home is paused.";
  const quiet = await send(chat, kim, "Anyone know a good plumber?");
  assert.deepEqual(await ask(chat, kim, quiet.id), []);
  assert.equal(await knex("messages").where({ conversation_id: chat }).andWhere("id", ">", quiet.id).first(), undefined, "not even the paused line");
  const called = await send(chat, kim, "Studio, are you there?");
  await ask(chat, kim, called.id);
  const lines = await knex("messages").where({ conversation_id: chat, kind: "event" }).andWhere("id", ">", called.id);
  assert.deepEqual(lines.map((line) => line.body.text), ["This home is paused."], "Studio, called, says the home is paused, once");
  assert.equal(calls.decisions.length, 0, "and Chorus decided nothing");
  assert.equal(turns.length, 0);
});

test("on, a decision that fails or answers in another shape stays quiet, and says so in the log without the conversation", async (context) => {
  const warn = context.mock.method(console, "warn", () => {});
  const { pat, kim, studio, chorus, calls, steer, turns, chatOf, say } = await setup(context);
  const chat = await chatOf([pat, kim]);
  for (const [answer, text] of [
    [new Error("The provider is down"), "What time is it in Tokyo?"],
    ["Sure, I'd answer that!", "Anyone fancy a coffee?"],
    ["{\"bot\": \"Studio\"}", "Who's got the keys?"]
  ]) {
    steer.decide = () => answer;
    assert.deepEqual(await say(chat, kim, text), []);
  }
  assert.equal(calls.decisions.length, 6, "each bot decided on each message");
  assert.equal(turns.length, 0, "and none took a turn");
  const lines = warn.mock.calls.map((call) => String(call.arguments[0])).filter((line) => line.includes("stayed quiet"));
  const both = (why) => [studio, chorus].map((bot) => `Bot ${bot} stayed quiet in chat ${chat}: ${why}`);
  assert.deepEqual(lines, [
    ...both("its decision failed: The provider is down"),
    ...both("its decision came back in another shape."),
    ...both("its decision came back in another shape.")
  ]);
  assert.ok(!lines.some((line) => /Tokyo|coffee|keys/u.test(line)), "never with the conversation");
});

test("on, a message for a bot that is busy waits, and the bot decides on it once it's free", async (context) => {
  const { reply, drain, as, pat, kim, calls, turns, steer, chatOf, send } = await setup(context);
  const chat = await chatOf([pat, kim]);
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  // Studio's turn on Kim's call, the first, tells the test it has begun, and waits for the test.
  let begun;
  const firstBegun = new Promise((resolve) => {
    begun = resolve;
  });
  steer.reply = async (bot, prompt) => {
    if (prompt) return `${bot.name} here.`;
    begun();
    return held.then(() => `${bot.name} here.`);
  };
  steer.decide = (bot, read) => (bot === "Studio" && />> \[Pat\]: .*rain/u.test(read) ? "REPLY" : "PASS");
  const called = await send(chat, kim, "Studio, can you plan Saturday?");
  const first = reply(chat, { afterMessageId: called.id }, undefined, as(kim));
  await withinOrFail(firstBegun, "Studio's turn on Kim's call beginning", 5000);

  const asked = await send(chat, pat, "Does anyone know if it'll rain on Saturday?");
  assert.equal((await reply(chat, { afterMessageId: asked.id }, undefined, as(pat))).pending, true, "Studio is still busy");
  release();
  await first;
  await drain();
  assert.deepEqual(turns.map((turn) => [turn.bot, turn.mayPass]), [["Studio", false], ["Studio", true]], "freed, Studio takes it up");
  assert.match(turns[1].prompt, /^\(The message "Does anyone know if it'll rain on Saturday\?" arrived while you were busy with the one before, so it hasn't been answered yet\. Nobody called you by name in it/u);
  assert.equal(turns[1].who.userId, pat, "for Pat, who wrote it");
  assert.equal(calls.decisions.filter((decision) => decision.bot === "Studio").length, 1, "having decided on it once, when it was free");
});

test("on, a call that comes while the bot decides on an earlier message is answered once it passes", async (context) => {
  const { reply, drain, as, pat, kim, calls, turns, steer, chatOf, send } = await setup(context);
  const chat = await chatOf([pat, kim]);
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  // Studio's decision on Kim's chatter, the first, waits for the test, which hears it asked; every other passes at once.
  let asking;
  const firstAsked = new Promise((resolve) => {
    asking = resolve;
  });
  steer.decide = () => {
    asking();
    return calls.decisions.length === 1 ? held.then(() => "PASS") : "PASS";
  };
  const chatter = await send(chat, kim, "Lunch at one, Pat?");
  const first = reply(chat, { afterMessageId: chatter.id }, undefined, as(kim));
  await firstAsked;
  assert.deepEqual(calls.decisions.map((decision) => decision.bot), ["Studio"], "Studio is deciding on Kim's chatter");

  const called = await send(chat, pat, "Studio, what's next?");
  assert.equal((await reply(chat, { afterMessageId: called.id }, undefined, as(pat))).pending, true, "Studio is deciding");
  release();
  await first;
  await drain();
  assert.deepEqual(turns.map((turn) => [turn.bot, turn.mayPass, turn.who.userId]), [["Studio", false, pat]], "having passed, Studio answers the call");
  assert.match(turns[0].prompt, /^\(The message "Studio, what's next\?" arrived while you were busy with the one before, so it hasn't been answered yet\. Answer it now\.\)$/u);
});

test("on, the reply path's statements are the same for a chat of 4 messages as for one of 40", async (context) => {
  const { knex, homeId, pat, kim, calls, chatOf, send, ask, drain } = await setup(context);
  const chatWith = async (count) => {
    const chat = await chatOf([pat, kim]);
    await seedMessages(knex, {
      homeId,
      chatId: chat,
      rows: Array.from({ length: count }, (_, at) => ({ userId: at % 2 ? pat : kim, body: { text: `Line ${at} of the chat`, authorName: at % 2 ? "Pat" : "Kim" } }))
    });
    return chat;
  };
  // Only the reply's statements: what the message itself left running (its bots' memories noticing it, D-113) ends first.
  const counted = async (chat) => {
    const message = await send(chat, pat, "Sounds good to me");
    await drain();
    return queriesDuring(knex, () => ask(chat, pat, message.id));
  };
  const short = await counted(await chatWith(3));
  const long = await counted(await chatWith(39));
  assert.equal(calls.decisions.length, 4, "both bots decided in both chats");
  assert.equal(long, short, "the same statements whatever the chat's length");
});

test("a decision reads a fraction of what a turn reads: no tools, a dozen lines, a word out", async (context) => {
  const { knex, homeId, pat, kim, calls, steer, chatOf, say } = await setup(context, { realTurns: true });
  const chat = await chatOf([pat, kim]);
  // A room that has talked a while: twenty lines before.
  await seedMessages(knex, {
    homeId,
    chatId: chat,
    rows: Array.from({ length: 20 }, (_, at) => ({ userId: at % 2 ? pat : kim, body: { text: `Line ${at}: the artwork for the spring fair needs a decision soon`, authorName: at % 2 ? "Pat" : "Kim" } }))
  });
  steer.turnText = () => "Question 4 of 6. What must never appear on the poster? Tell me which of those is wrong.";
  steer.decide = () => "PASS";
  assert.deepEqual(await say(chat, pat, "Studio, run me through the poster questionnaire"), [
    "Question 4 of 6. What must never appear on the poster? Tell me which of those is wrong."
  ]);
  // A message calling no bot, which Studio carries on and Chorus decides on (a call reaches the bot called alone, D-193).
  await say(chat, pat, "And the next one?");
  const turn = calls.turns.find((call) => call.tools.length);
  assert.ok(turn, "Studio's turn called the model with its tools");
  const passed = calls.decisions.find((decision) => decision.bot === "Chorus");
  const measured = `Chorus' PASS decision read ${passed.tokens} tokens; Studio's turn read ${turn.tokens} (its prompt and tools, 4 characters a token, as the agent loop counts them).`;
  context.diagnostic(measured);
  assert.deepEqual(passed.tools, [], "a decision has none");
  // 545 since D-316 added the rule that a question to the bots in general is theirs (its 187 characters, 48 tokens).
  assert.equal(passed.tokens, 545, measured);
  // The turn's size is every tool's description and Mercbot's rules, which change with any tool: the rule is the ratio.
  assert.ok(passed.tokens * 10 < turn.tokens, measured);
});

test("only the chat's maker and the home's owners and admins switch it, true or false, never in a direct chat", async (context) => {
  const { knex, chats, homeId, pat, kim, lee, studio, owner, as, chatOf, joinsIn } = await setup(context);
  const chat = await chatOf([pat, kim, lee], { madeBy: kim, botsJoinIn: false });

  await assert.rejects(chats.change(chat, { botsJoinIn: true }, as(lee)), { statusCode: 403, code: "bots_chat_manage_forbidden" }, "another member: refused");
  assert.equal(await joinsIn(chat), false, "and nothing changed");
  await assert.rejects(chats.change(chat, { botsJoinIn: "yes" }, as(kim)), { statusCode: 400, code: "bots_join_in_invalid" }, "only true or false");

  const on = await chats.change(chat, { botsJoinIn: true }, as(kim));
  assert.equal(on.chat.botsJoinIn, true, "its maker switches it on, and the chat says so");
  assert.equal(on.chat.title, null, "a change of the switch alone leaves the title");
  assert.equal((await chats.change(chat, { botsJoinIn: false }, owner)).chat.botsJoinIn, false, "an owner switches it off");
  assert.equal(await joinsIn(chat), false);
  assert.equal((await chats.change(chat, { title: "Plans" }, as(kim))).chat.botsJoinIn, false, "a rename leaves the switch");

  const { id: direct } = await seedChat(knex, { homeId, direct: { userId: pat, botId: studio }, bots: [studio] });
  await assert.rejects(chats.change(direct, { botsJoinIn: true }, owner), { statusCode: 409, code: "bots_chat_direct" }, "a direct chat has one person");
  assert.equal((await chats.get(chat, as(lee))).chat.botsJoinIn, false, "everyone in it reads the setting");
});

test("a new chat starts on, as the app makes one and by the column's own default (D-129)", async (context) => {
  const { knex, chats, homeId, pat, kim, studio, as, joinsIn } = await setup(context);
  const { chat: made } = await chats.create({ title: "Artwork", people: [kim], bots: [studio] }, as(pat));
  assert.equal(made.botsJoinIn, true, "a room made as the app makes one starts on");
  assert.equal(await joinsIn(made.id), true);
  const [row] = await knex("conversations").insert({ workspace_id: homeId, kind: "public", title: "Written elsewhere", made_by: pat }).returning("id");
  assert.equal(await joinsIn(String(row.id)), true, "a chat that names no setting starts on");
});
