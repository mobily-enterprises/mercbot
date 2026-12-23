import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { newPeople } from "../support/homes.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";

// A bot's start_room (D-122): a room with the home's bots and people, proposed on a card for the person the bot works
// for, made only on their yes, as them, with exactly the card's members and the bot's brief as its first message after
// the start line; the card then names the room to open. Nobody else answers it, "Don't do it" makes nothing, a bot or a
// person outside the home is refused, and the brief (this private chat's words) is nowhere but on the card until the
// yes. The state note names the home's Builder. A stand-in for the model; no provider. One home, made once: Anna and
// Ben in their private chat Plans with Anna's bot Whiskers, Cleo in the home, Zed in another; each test asks its own card
// there, and its own brief. A test that archives a bot or takes a person out of the home adds its own to the home, so
// the home's others stay as every test finds them.

// What each turn's stand-in model calls, what the tools answered, each turn's state note, and which bot each turn was,
// with its prompt.
let calls = [];
const answers = [];
const states = [];
const turns = [];
const sharedCleanups = [];
let world = null;

before(async () => {
  const kit = await startChatTurns({ after: (work) => sharedCleanups.push(work) }, {
    apps: { apps: { builder: async () => world.builder } },
    reply: async (bot, _history, tools, state, prompt) => {
      states.push(state);
      turns.push({ bot: bot.name, prompt });
      for (const [tool, input] of calls) answers.push(tools[tool] ? await tools[tool].execute(input) : { missing: tool });
      calls = [];
      return { text: "Asked.", transcript: [] };
    }
  });
  const { homeId, people: [anna, ben, cleo] } = await homeOfPeople(kit, ["Anna", "Ben", "Cleo"]);
  const { people: [zed] } = await homeOfPeople(kit, ["Zed"]);
  const [whiskers, mercbot, retired] = await botsOf(kit, homeId, anna, ["Whiskers", "Mercbot", "Retired"]);
  await kit.knex("bots").where({ id: retired }).update({ archived_at: new Date() });
  const plans = await seedChat(kit.knex, { homeId, kind: "private", title: "Plans", people: [anna, ben], bots: [whiskers] });
  // Every home has a Builder (D-169): its main bot, Mercbot, until another is chosen.
  world = { kit, homeId, anna, ben, cleo, zed, whiskers, mercbot, plans, builder: { id: mercbot, name: "Mercbot", color: "#1E86FC" } };
});
after(async () => {
  while (sharedCleanups.length) await sharedCleanups.pop()();
});

const as = (person) => memberOptions({ userId: person, homeId: world.homeId });
/** Anna asks Whiskers in Plans, whose turn calls `tools`; the newest card there. */
async function ask(tools) {
  const { kit, plans, anna } = world;
  calls = tools;
  const sent = await kit.turns.chat.sendMessage(plans.id, { text: "Whiskers?" }, as(anna));
  await kit.turns.chat.reply(plans.id, { afterMessageId: sent.messages.at(-1).id }, undefined, as(anna));
  await kit.drain();
  return newestCard();
}
const newestCard = () => world.kit.knex("messages").where({ conversation_id: world.plans.id, kind: "choice" }).orderBy("id", "desc").first();
/** The home's chats but Plans, oldest first: the rooms the cards made. */
const rooms = () => world.kit.knex("conversations").where({ workspace_id: world.homeId }).whereNot({ id: world.plans.id }).orderBy("id");
/** The newest line Plans hears of a card's answer. */
const heard = () => world.kit.knex("messages").where({ conversation_id: world.plans.id, kind: "event" }).orderBy("id", "desc").first();

test("the state note names the home's Builder, and never speaks of a home without one", async () => {
  await ask([]);
  assert.match(states.at(-1), /^- This home's Builder: Mercbot\.$/mu);
  assert.ok(!/no Builder/u.test(states.at(-1)));
});

// Each of these is the model's to fix: the tool answers why, and no card is made.
const BRIEF = "Mercbot, please build a database of the cats.";

test("a bot that isn't in the home is the model's to fix: no card", async () => {
  const before = (await newestCard())?.id ?? null;
  await ask([["startRoom", { title: "Cats", bots: ["Nobody"], brief: BRIEF }]]);
  assert.deepEqual(answers.at(-1), { error: `There's no bot called "Nobody" in this home. The home's bots are in the Current state note.` });
  assert.equal((await newestCard())?.id ?? null, before);
});

test("an archived bot is the model's to fix: no card", async () => {
  const before = (await newestCard())?.id ?? null;
  await ask([["startRoom", { title: "Cats", bots: ["Retired"], brief: BRIEF }]]);
  assert.deepEqual(answers.at(-1), { error: "Retired is archived, so it can't be in a new room." });
  assert.equal((await newestCard())?.id ?? null, before);
});

test("a person outside the home is the model's to fix: no card", async () => {
  const before = (await newestCard())?.id ?? null;
  await ask([["startRoom", { title: "Cats", bots: ["Mercbot"], people: ["Zed"], brief: BRIEF }]]);
  assert.deepEqual(answers.at(-1), { error: `Nobody called "Zed" is in this home: a room has only the home's people.` });
  assert.equal((await newestCard())?.id ?? null, before);
});

test("the card is the asker's: private by default, the bot and the person always in it, and nothing is made until the yes", async () => {
  const { kit, plans, anna, cleo, whiskers, mercbot } = world;
  const brief = "Mercbot, please build a database of Anna's cats: Tom is 3 and sees the vet in May.";
  const made = (await rooms()).length;
  const card = await ask([["startRoom", { title: "Cats database", bots: ["mercbot"], people: ["Cleo"], brief }]]);
  assert.equal(answers.at(-1).status, "waiting_for_approval");
  assert.equal(card.body.for.id, anna);
  assert.equal(card.body.action.id, "start_room");
  assert.deepEqual(card.body.action.args, {
    title: "Cats database",
    kind: "private",
    bots: [{ id: whiskers, name: "Whiskers" }, { id: mercbot, name: "Mercbot" }],
    people: [{ id: anna, name: "Anna" }, { id: cleo, name: "Cleo" }],
    // The brief is for the Builder, which it @-mentions: "Mercbot, …" reads "@Mercbot, …".
    brief: `@${brief}`,
    to: mercbot
  });
  assert.equal(card.body.question, "Start the private room \"Cats database\" with you, Cleo, Whiskers and Mercbot?");
  assert.equal((await rooms()).length, made, "nothing is made until the yes");
  // The brief carries this private chat's words: until the yes, it's only on the card Anna sees.
  const holding = await kit.knex("messages").whereRaw("body::text like ?", ["%Tom is 3%"]).select("conversation_id", "kind");
  assert.deepEqual(holding.map((row) => [String(row.conversation_id), row.kind]), [[plans.id, "choice"]]);
});

test("someone else in the chat can't answer the asker's card, and nothing is made", async () => {
  const { kit, plans, ben } = world;
  const made = (await rooms()).length;
  const card = await ask([["startRoom", { title: "Shared", bots: ["Mercbot"], brief: "Mercbot, a shared list, please." }]]);
  await assert.rejects(kit.turns.chat.answerChoice(plans.id, String(card.id), ["Go ahead"], as(ben)), { statusCode: 403, code: "bots_waiting_for_other" });
  assert.equal((await rooms()).length, made);
});

test("on the yes, the room has exactly the card's people and bots, Anna's start line, the brief, and the Builder's one answer, and the card names it", async () => {
  const { kit, plans, anna, cleo, whiskers, mercbot } = world;
  const brief = "Mercbot, please build a list of Anna's plants: the fern wants water on Mondays.";
  const card = await ask([["startRoom", { title: "Plants list", bots: ["Mercbot"], people: ["Cleo"], brief }]]);
  const made = (await rooms()).length;
  const before = turns.length;
  const answered = await kit.turns.chat.answerChoice(plans.id, String(card.id), ["Go ahead"], as(anna));
  await kit.drain();
  const all = await rooms();
  assert.equal(all.length, made + 1);
  const room = all.at(-1);
  assert.deepEqual([room.kind, room.title, String(room.made_by)], ["private", "Plants list", anna]);
  const seated = await kit.knex("chat_people").where({ conversation_id: room.id }).pluck("user_id");
  assert.deepEqual(seated.map(String).sort(), [anna, cleo].sort());
  const bots = await kit.knex("chat_bots").where({ conversation_id: room.id }).pluck("bot_id");
  assert.deepEqual(bots.map(String).sort(), [whiskers, mercbot].sort());
  const lines = await kit.knex("messages").where({ conversation_id: room.id }).orderBy("id");
  assert.deepEqual(lines.map((line) => [line.kind, line.role, line.body.text]), [
    ["event", "user", "Anna started this room."],
    ["text", "bot", brief.replace(/^Mercbot/u, `<@bot:${mercbot}>`)],
    ["text", "bot", "Asked."]
  ]);
  assert.deepEqual(lines.slice(1).map((line) => String(line.author_bot_id)), [whiskers, mercbot]);
  assert.deepEqual(lines[1].body.mentions, [{ id: mercbot, name: "Mercbot" }]);
  assert.equal(lines[2].body.answersBot, whiskers, "a reply to Whiskers' brief, which counts toward the bots' limit");
  assert.deepEqual(turns.slice(before).map((turn) => turn.bot), ["Mercbot"], "one turn, the Builder's; none from Whiskers");
  assert.match(turns.at(-1).prompt, /^\(Whiskers started this room with the person, and its brief above is for you/u);
  // The card names the room, and the chat hears it was started.
  assert.deepEqual(answered.messages[0].body.done, { chatId: String(room.id) });
  const said = await heard();
  assert.deepEqual([said.body.text, said.body.name], ["Started the room", "Plants list"]);
});

test("\"Don't do it\" makes nothing", async () => {
  const { kit, plans, anna } = world;
  const made = (await rooms()).length;
  const declined = await ask([["startRoom", { title: "Dogs", kind: "public", bots: ["Mercbot"], brief: "Dogs, please." }]]);
  assert.equal(declined.body.question, "Start the public room \"Dogs\" with you, Whiskers and Mercbot?");
  await kit.turns.chat.answerChoice(plans.id, String(declined.id), ["Don't do it"], as(anna));
  assert.equal((await rooms()).length, made);
});

test("a bot archived since the card is said on the yes, and nothing is made", async () => {
  const { kit, plans, anna, homeId } = world;
  const [pip] = await botsOf(kit, homeId, anna, ["Pip"]);
  const made = (await rooms()).length;
  const later = await ask([["startRoom", { title: "Later", bots: ["Pip"], people: ["Ben"], brief: "Later, please." }]]);
  await kit.knex("bots").where({ id: pip }).update({ archived_at: new Date() });
  await kit.turns.chat.answerChoice(plans.id, String(later.id), ["Go ahead"], as(anna));
  const refused = await heard();
  assert.deepEqual([refused.body.text, refused.body.detail], ["The room wasn't started", "Pip is archived. Resume it to continue. The room wasn't started."]);
  assert.equal((await rooms()).length, made);
});

test("a person who left the home since the card is said on the yes, and nothing is made", async (context) => {
  const { kit, plans, anna, homeId } = world;
  const [dora] = await newPeople({ knex: kit.knex, cleanup: context }, ["Dora"]);
  await kit.knex("workspace_memberships").insert({ workspace_id: homeId, user_id: dora, role_sid: "member", status: "active" });
  const made = (await rooms()).length;
  const gone = await ask([["startRoom", { title: "Gone", people: ["Dora"], brief: "Gone, please." }]]);
  await kit.knex("workspace_memberships").where({ workspace_id: homeId, user_id: dora }).del();
  await kit.turns.chat.answerChoice(plans.id, String(gone.id), ["Go ahead"], as(anna));
  const refused = await heard();
  assert.deepEqual([refused.body.text, refused.body.detail], ["The room wasn't started", "Someone on the card isn't in this home any more. The room wasn't started."]);
  assert.equal((await rooms()).length, made);
});
