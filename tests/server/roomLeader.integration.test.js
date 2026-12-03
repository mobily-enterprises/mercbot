import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { createChatMembers } from "../../packages/bots/src/server/chatMembers.js";
import { createChatRoutines } from "../../packages/bots/src/server/chatRoutines.js";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A chat's leader (D-197): the bot that alone uses the chat's computer and runs its routines. The first bot in the chat
// leads; whoever may invite bots chooses another, which the chat says with a line; the chosen one taken out, the next
// leads; an archived bot never leads. The chat's view and the directory (which the bots' tools read) agree.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A home with Anna (owner) and Ben, Carla not in it, and the bots Chef, Pulse and Otto. */
async function home(context) {
  const [anna, ben, carla] = (await knex("users").orderBy("id").limit(3).pluck("id")).map(String);
  const [row] = await knex("workspaces").insert({ slug: `leader-${randomBytes(5).toString("hex")}`, name: "Rossi", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: anna, role_sid: "owner", status: "active" },
    { workspace_id: homeId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  const bot = async (name) => String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name, color: "#1E86FC" }).returning("id"))[0].id);
  return { homeId, anna, ben, carla, chef: await bot("Chef"), pulse: await bot("Pulse"), otto: await bot("Otto") };
}

function chatService({ records, systemContext }) {
  const heard = [];
  const chats = createChatMembers({
    records,
    systemContext,
    notices: {
      publishEach: async (_topic, keys, event) => heard.push(event),
      publishMany: async (_topic, news) => news.forEach(({ event }) => heard.push(event))
    },
    computer: { chatRemoved: async () => {} },
    pauseWork: async () => {},
    forget: async () => {}
  });
  return { chats, heard };
}

test("the first bot leads; another chosen leads and the chat says so; the chosen one taken out, the next leads", async (context) => {
  const parts = await startChatRecords(knex, context);
  const { homeId, anna, chef, pulse, otto } = await home(context);
  const { chats, heard } = chatService(parts);
  const asAnna = memberOptions({ userId: anna, homeId, role: "owner", permissions: ["workspace.settings.update"] });
  const leaderOf = async (chatId) => (await parts.records.directory.leaderOf(chatId, asAnna))?.botName ?? null;

  const { chat: kitchen } = await chats.create({ title: "Kitchen", bots: [chef, pulse, otto] }, asAnna);
  assert.equal(kitchen.leaderBotId, chef, "the first bot in the chat leads");
  assert.equal(await leaderOf(kitchen.id), "Chef");

  heard.length = 0;
  const { chat: chosen } = await chats.chooseLeader(kitchen.id, pulse, asAnna);
  assert.equal(chosen.leaderBotId, pulse);
  assert.equal(await leaderOf(kitchen.id), "Pulse");
  const lines = await knex("messages").where({ conversation_id: kitchen.id, kind: "event" }).orderBy("id", "desc").limit(1);
  assert.equal(lines[0].body.text, "Pulse leads this chat now: it uses the chat's computer and runs its routines.");
  assert.deepEqual(heard.map((event) => event.type), ["chat", "messages"], "its people hear the change and the new line");

  // Pulse taken out: the first bot left leads again (Chef), chosen, with its line, which its people hear of with the
  // change; and with Chef out too, Otto.
  heard.length = 0;
  await chats.removeBot(kitchen.id, pulse, asAnna);
  assert.deepEqual(heard.map((event) => event.type), ["chat", "messages"], "its people hear of the change and its lines");
  assert.equal(await leaderOf(kitchen.id), "Chef");
  await chats.removeBot(kitchen.id, chef, asAnna);
  assert.equal((await chats.get(kitchen.id, asAnna)).chat.leaderBotId, otto);
  assert.equal(await leaderOf(kitchen.id), "Otto");
});

test("an archived bot never leads, a bot not in the chat can't be chosen, and only someone who may invite bots chooses", async (context) => {
  const parts = await startChatRecords(knex, context);
  const { homeId, anna, carla, chef, pulse, otto } = await home(context);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: carla, role_sid: "member", status: "active" });
  const { chats } = chatService(parts);
  const asAnna = memberOptions({ userId: anna, homeId, role: "owner", permissions: ["workspace.settings.update"] });
  const asCarla = memberOptions({ userId: carla, homeId });

  const { chat: secret } = await chats.create({ kind: "private", title: "Surprise", bots: [chef, pulse] }, asAnna);
  await knex("bots").where({ id: chef }).update({ archived_at: new Date() });
  assert.equal((await parts.records.directory.leaderOf(secret.id, asAnna))?.botName, "Pulse", "the archived first bot is passed over");
  assert.equal((await chats.get(secret.id, asAnna)).chat.leaderBotId, pulse);
  await assert.rejects(chats.chooseLeader(secret.id, chef, asAnna), { statusCode: 409, code: "bots_bot_archived" });
  await assert.rejects(chats.chooseLeader(secret.id, otto, asAnna), { statusCode: 404, code: "bots_not_in_chat" });
  await assert.rejects(chats.chooseLeader(secret.id, pulse, asCarla), { statusCode: 404, code: "bots_chat_not_found" }, "Carla isn't in the private chat");

  // A person's direct chat with a bot has that bot alone: no one chooses another there, nor through it.
  const withPulse = await parts.records.chats.direct(pulse, asAnna);
  await assert.rejects(chats.chooseLeader(withPulse.id, pulse, asAnna), { statusCode: 409, code: "bots_chat_direct" });
  assert.equal((await knex("conversations").where({ id: withPulse.id }).first()).lead_chat_bot_id, null);

  // A chat whose bots are all archived has no leader.
  await knex("bots").where({ id: pulse }).update({ archived_at: new Date() });
  assert.equal(await parts.records.directory.leaderOf(secret.id, asAnna), null);
});

test("only the leader runs routines: the others' move to a leader chosen, and a leader's to the next when it's taken out", async (context) => {
  const parts = await startChatRecords(knex, context);
  const { homeId, anna, chef, pulse, otto } = await home(context);
  const { chats } = chatService(parts);
  const asAnna = memberOptions({ userId: anna, homeId, role: "owner", permissions: ["workspace.settings.update"] });
  const { chat: kitchen } = await chats.create({ title: "Kitchen", bots: [chef, pulse, otto] }, asAnna);
  const seatOf = async (botId) => String((await knex("chat_bots").where({ conversation_id: kitchen.id, bot_id: botId }).first()).id);
  const routine = async (botId, name) => knex("bot_routines").insert({
    workspace_id: homeId, chat_bot_id: await seatOf(botId), made_by: anna, name, schedule: "Every morning", cron: "0 8 * * *",
    timezone: "UTC", instructions: "Say hello", enabled: true
  });
  // Routines a bot had before only the leader ran them, and one elsewhere that stays where it is.
  await routine(chef, "Prices");
  await routine(otto, "Stock");
  const { chat: elsewhere } = await chats.create({ title: "Elsewhere", bots: [otto] }, asAnna);
  await knex("bot_routines").insert({ workspace_id: homeId, chat_bot_id: (await knex("chat_bots").where({ conversation_id: elsewhere.id }).first()).id,
    made_by: anna, name: "Elsewhere", schedule: "Every morning", timezone: "UTC", instructions: "Say hello", enabled: true });
  const whose = async () => Object.fromEntries((await knex("bot_routines").join("chat_bots", "chat_bots.id", "bot_routines.chat_bot_id")
    .whereIn("chat_bots.conversation_id", [kitchen.id, elsewhere.id]).select("bot_routines.name", "chat_bots.bot_id")).map((row) => [row.name, String(row.bot_id)]));
  const lastLine = async () => (await knex("messages").where({ conversation_id: kitchen.id, kind: "event" }).orderBy("id", "desc").first()).body.text;

  await chats.chooseLeader(kitchen.id, pulse, asAnna);
  assert.deepEqual(await whose(), { Prices: pulse, Stock: pulse, Elsewhere: otto }, "the chat's routines are Pulse's now; another chat's aren't touched");
  assert.equal(await lastLine(), 'The routines "Prices" and "Stock" run as Pulse now, as it leads this chat.');

  // Pulse taken out: Chef leads again, and Pulse's routines go to it rather than with Pulse's seat.
  await chats.removeBot(kitchen.id, pulse, asAnna);
  assert.deepEqual(await whose(), { Prices: chef, Stock: chef, Elsewhere: otto });
  assert.equal(await lastLine(), 'The routines "Prices" and "Stock" run as Chef now, as it leads this chat.');
  // A bot that doesn't lead taken out moves nothing and says nothing.
  const lines = await knex("messages").where({ conversation_id: kitchen.id, kind: "event" }).count({ count: "*" }).first();
  await chats.removeBot(kitchen.id, otto, asAnna);
  assert.deepEqual(await whose(), { Prices: chef, Stock: chef, Elsewhere: otto });
  assert.deepEqual(await knex("messages").where({ conversation_id: kitchen.id, kind: "event" }).count({ count: "*" }).first(), lines);
});

test("the last bot taken out leaves its routines waiting, paused, with a warning, and the next bot that joins takes them over", async (context) => {
  const parts = await startChatRecords(knex, context);
  const { homeId, anna, chef, pulse } = await home(context);
  const { chats } = chatService(parts);
  const routinesOf = createChatRoutines({ records: parts.records });
  const asAnna = memberOptions({ userId: anna, homeId, role: "owner", permissions: ["workspace.settings.update"] });
  const { chat: shed } = await chats.create({ title: "Shed", bots: [chef] }, asAnna);
  const seat = String((await knex("chat_bots").where({ conversation_id: shed.id, bot_id: chef }).first()).id);
  const [made] = await knex("bot_routines").insert({
    workspace_id: homeId, chat_bot_id: seat, made_by: anna, name: "Water plants", schedule: "Every morning", cron: "0 8 * * *",
    timezone: "UTC", instructions: "Say hello", enabled: true, next_run_at: knex.raw("now() + interval '1 hour'")
  }).returning("id");
  const row = () => knex("bot_routines").where({ id: made.id }).first("chat_bot_id", "conversation_id", "enabled", "next_run_at");
  const lastLine = async () => (await knex("messages").where({ conversation_id: shed.id, kind: "event" }).orderBy("id", "desc").first()).body.text;

  // Chef, its only bot, taken out: the routine waits in the chat with no bot, paused, and the chat says so.
  const { chat: alone } = await chats.removeBot(shed.id, chef, asAnna);
  assert.deepEqual(await row(), { chat_bot_id: null, conversation_id: shed.id, enabled: false, next_run_at: null });
  assert.equal(await lastLine(), "The routine \"Water plants\" won't run until a bot joins this chat: paused, it waits for one.");
  assert.equal(alone.waitingRoutines, 1, "the room's view counts it, for its warning");
  const [listed] = (await routinesOf.routinesIn(shed.id, asAnna)).routines;
  assert.deepEqual([listed.name, listed.waitingForBot, listed.botId, listed.canResume], ["Water plants", true, null, false]);
  await assert.rejects(routinesOf.switchRoutine(made.id, true, asAnna), { statusCode: 409, code: "bots_routine_no_bot" });

  // Pulse joins: it leads, takes the routine over, still paused, and the warning goes.
  const { chat: back } = await chats.addBot(shed.id, pulse, asAnna);
  const pulseSeat = String((await knex("chat_bots").where({ conversation_id: shed.id, bot_id: pulse }).first()).id);
  assert.deepEqual(await row(), { chat_bot_id: pulseSeat, conversation_id: null, enabled: false, next_run_at: null });
  assert.ok((await knex("messages").where({ conversation_id: shed.id, kind: "event" }).pluck("body")).some((body) =>
    body.text === "Pulse takes over the paused routine \"Water plants\": resume it when you want it to run."));
  assert.equal(back.waitingRoutines, 0);
  assert.equal((await routinesOf.switchRoutine(made.id, true, asAnna)).routine.enabled, true, "and Anna can resume it now");
});

test("a routine waiting with no bot in a private chat is the chat's alone: someone outside it can't read, resume or delete it", async (context) => {
  const parts = await startChatRecords(knex, context);
  const { homeId, anna, ben, chef } = await home(context);
  const { chats } = chatService(parts);
  const routinesOf = createChatRoutines({ records: parts.records });
  const asAnna = memberOptions({ userId: anna, homeId, role: "owner", permissions: ["workspace.settings.update"] });
  const asBen = memberOptions({ userId: ben, homeId });
  const { chat: diary } = await chats.create({ kind: "private", title: "Diary", bots: [chef] }, asAnna);
  const seat = String((await knex("chat_bots").where({ conversation_id: diary.id, bot_id: chef }).first()).id);
  const [made] = await knex("bot_routines").insert({ workspace_id: homeId, chat_bot_id: seat, made_by: anna, name: "Journal", schedule: "every day", instructions: "x" }).returning("id");
  await chats.removeBot(diary.id, chef, asAnna);
  assert.equal((await knex("bot_routines").where({ id: made.id }).first()).conversation_id, diary.id, "it waits in Diary");

  // Ben is in the home but not in Diary: none of it reaches him, by the chat, by the routine's id, or in the home's list.
  await assert.rejects(routinesOf.routinesIn(diary.id, asBen), (error) => error.statusCode === 404);
  await assert.rejects(routinesOf.switchRoutine(made.id, false, asBen), { statusCode: 404, code: "bots_routine_not_found" });
  await assert.rejects(routinesOf.deleteRoutine(made.id, asBen), { statusCode: 404, code: "bots_routine_not_found" });
  assert.deepEqual((await routinesOf.routinesOfHome(asBen)).map((routine) => routine.name), []);
  assert.equal(await parts.records.work.routine(made.id, asBen), null);
  // Anna, in it, sees it.
  assert.deepEqual((await routinesOf.routinesOfHome(asAnna)).map((routine) => routine.name), ["Journal"]);
});
