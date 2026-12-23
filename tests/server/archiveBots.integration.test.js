import assert from "node:assert/strict";
import test, { after } from "node:test";
import { seedChat } from "../support/chatFixtures.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// A whole bot archived and unarchived (D-108), reworked onto chats as a member of the home who has left (D-112, plan
// 5.1): who may and what's refused, a bot staying a member of its chats and shown as archived, its work paused in every
// chat it's in while the chats' computers carry on, a chat it led led by the next bot (D-197), the home hearing it, and
// the Team list's statements however many are archived. The turns' pauseWork, which pauses the routines and watches and writes the lines, is proved with the turns.

const knex = await connectTestDatabase();
after(() => knex.destroy());

test("a bot is archived for everyone and unarchived as it was, by its maker and the home's owners and admins only", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { anna, ben, as, bot } = await seedHome(knex, context);
  const pulse = await bot("Pulse", { made_by: ben });
  const chef = await bot("Chef");
  const other = await seedHome(knex, context);
  const theirs = await other.bot("Theirs");

  await assert.rejects(kit.archive.archiveBot(chef, as("ben")), { statusCode: 403, code: "bots_archive_forbidden" }, "Ben didn't make Chef");
  await assert.rejects(kit.archive.archiveBot(theirs, as("anna")), { statusCode: 404, code: "bots_bot_not_found", message: "Bot not found." }, "another home's bot isn't there");

  const archived = (await kit.archive.archiveBot(pulse, as("ben"))).bot;
  assert.equal(archived.archivedAt, (await knex("bots").where({ id: pulse }).first("archived_at")).archived_at.toISOString(), "Ben made Pulse, so he archives it");
  assert.equal(archived.archivedBy, "you");
  const seenByAnna = (await kit.botList.listBots(as("anna"))).bots.find((entry) => entry.id === pulse);
  // Ben is the test database's second user (tests/support/testUsers.mjs).
  assert.equal(seenByAnna.archivedBy, "Test User 2", "Anna sees who archived it");
  assert.equal(seenByAnna.canArchive, true, "and, an owner, may unarchive it");
  assert.equal((await kit.botList.listBots(as("ben"))).bots.find((entry) => entry.id === chef).canArchive, false);
  await assert.rejects(kit.settings.updateBot(pulse, { name: "Renamed" }, as("ben")), { statusCode: 409, code: "bots_bot_archived" });

  const heard = kit.calls.told.filter((notice) => notice.event.type === "bot" && notice.event.botId === pulse);
  assert.deepEqual(heard.map((notice) => notice.event.change), ["archived"]);
  assert.deepEqual(heard[0].keys.sort(), [anna, ben].sort(), "everyone in the home hears it");

  const back = (await kit.archive.unarchiveBot(pulse, as("anna"))).bot;
  assert.equal(back.archivedAt, null);
  assert.equal(back.archivedBy, null);
  assert.deepEqual(kit.calls.told.filter((notice) => notice.event.botId === pulse).map((notice) => notice.event.change), ["archived", "unarchived"]);
  await kit.archive.unarchiveBot(pulse, as("anna"));
  assert.equal(kit.calls.told.filter((notice) => notice.event.botId === pulse).length, 2, "unarchiving one that isn't archived tells no one");
});

test("the home's main bot and its Builder aren't archived, each saying what to do first", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { as, bot } = await seedHome(knex, context);
  const main = await bot("Mercbot", { is_main: true });
  const builder = await bot("Builder");
  kit.builder.id = builder;
  await assert.rejects(kit.archive.archiveBot(main, as("anna")), {
    statusCode: 409, code: "bots_archive_main",
    message: "Mercbot is this home's main bot, so it can't be archived. Make another bot the main bot in Settings first."
  });
  await assert.rejects(kit.archive.archiveBot(builder, as("anna")), {
    statusCode: 409, code: "bots_archive_builder",
    message: "Builder builds this home's apps, so it can't be archived. Make another bot the Builder in Settings first."
  });
  assert.equal((await kit.botList.listedBot(builder, as("anna"))).isBuilder, true);
});

test("the home's main bot can't be deleted either, even by an owner; another bot can", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { as, bot } = await seedHome(knex, context);
  const main = await bot("Mercbot", { is_main: true });
  const chef = await bot("Chef");
  await assert.rejects(kit.settings.deleteBot(main, as("anna")), {
    statusCode: 409, code: "bots_main_bot_delete",
    message: "Mercbot is this home's main bot, so it can't be deleted. Make another bot the main bot in Settings first."
  });
  assert.ok(await knex("bots").where({ id: main }).first(), "the main bot is kept");
  await kit.settings.deleteBot(chef, as("anna"));
  assert.equal(await knex("bots").where({ id: chef }).first(), undefined, "an ordinary bot is deleted");
});

test("a bot is deleted only by its maker and the home's owners and admins: anyone else is refused in words and it stays", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { ben, as, bot } = await seedHome(knex, context);
  const chef = await bot("Chef");
  const pulse = await bot("Pulse", { made_by: ben });
  await assert.rejects(kit.settings.deleteBot(chef, as("ben")), {
    statusCode: 403, code: "bots_delete_forbidden",
    message: "Only the person who made Chef and the home's owners and admins can delete it."
  });
  assert.ok(await knex("bots").where({ id: chef }).first(), "Ben didn't make Chef, so it's kept");
  assert.deepEqual(kit.calls.told.filter((notice) => notice.event.type === "bot"), [], "nobody hears of a delete that didn't happen");
  await kit.settings.deleteBot(pulse, as("ben"));
  assert.equal(await knex("bots").where({ id: pulse }).first(), undefined, "Ben made Pulse, so he deletes it");
});

test("a deleted bot's direct chats go, each one's person hearing it, its home named", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, ben, as, bot } = await seedHome(knex, context);
  const chef = await bot("Chef");
  const annas = await seedChat(knex, { homeId, direct: { userId: anna, botId: chef } });
  const bens = await seedChat(knex, { homeId, direct: { userId: ben, botId: chef } });
  await kit.settings.deleteBot(chef, as("anna"));
  // A page of another home of theirs leaves the news alone: its routes read only its own home's chats.
  assert.deepEqual(kit.calls.told.filter((notice) => notice.event.type === "chat"), [
    { topic: "bots", keys: [anna], event: { type: "chat", chatId: annas.id, change: "deleted", homeId } },
    { topic: "bots", keys: [ben], event: { type: "chat", chatId: bens.id, change: "deleted", homeId } }
  ]);
});

test("archiving pauses its work in every chat it's in, private ones too, once, and leaves the chats' computers as they are", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, ben, as, bot } = await seedHome(knex, context);
  const chef = await bot("Chef");
  const kitchen = await seedChat(knex, { homeId, title: "Kitchen", people: [anna, ben], bots: [chef] });
  const bens = await seedChat(knex, { homeId, kind: "private", title: "Ben's plans", people: [ben], bots: [chef] });
  const annas = await seedChat(knex, { homeId, direct: { userId: anna, botId: chef } });
  const seats = [kitchen, bens, annas].map((chat) => ({ id: chat.chatBotIds.get(chef), chatId: chat.id }));

  await kit.archive.archiveBot(chef, as("anna"));
  assert.deepEqual(kit.calls.paused, [{ seats, text: "Paused while archived" }], "every chat with it, Ben's private one too");
  assert.deepEqual(kit.calls.pauseDetails, [
    'Chef was archived, so its routine "Prices" and watch "Stock" paused. They stay paused when Chef is resumed: resume them in Settings → Recurring tasks.'
  ], "the line says where to resume what paused");
  assert.deepEqual(kit.calls.pauseReasons, ["bot_archived"], "its watches say they paused because their bot was archived");
  assert.deepEqual(kit.calls.sleeps, [], "a chat's computer is the chat's: nothing puts it to sleep");

  // It stays a member of each chat, shown as archived: it has left, and never speaks there (R3).
  const shown = (await kit.chats.get(kitchen.id, as("ben"))).chat.bots;
  assert.deepEqual(shown.map((entry) => [entry.botId, entry.archived]), [[chef, true]]);

  await kit.archive.archiveBot(chef, as("anna"));
  assert.equal(kit.calls.paused.length, 1, "archiving it again pauses nothing more");
});

test("a bot archived or deleted where it leads passes the lead to the next bot, with its routines there; unarchived, it doesn't take it back", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, as, bot } = await seedHome(knex, context);
  const [chef, pulse, otto] = [await bot("Chef"), await bot("Pulse"), await bot("Otto")];
  const kitchen = await seedChat(knex, { homeId, title: "Kitchen", people: [anna], bots: [chef, pulse, otto] });
  const garden = await seedChat(knex, { homeId, title: "Garden", people: [anna], bots: [pulse, chef] });
  const routine = (chat, botId, name) => knex("bot_routines").insert({
    workspace_id: homeId, chat_bot_id: chat.chatBotIds.get(botId), made_by: anna, name, schedule: "every day", instructions: "x", enabled: true
  });
  await routine(kitchen, chef, "Prices");
  await routine(garden, chef, "Water");
  const lead = async (chat) => String((await knex("conversations").where({ id: chat.id }).first()).lead_chat_bot_id ?? "");
  const lines = async (chat) => (await knex("messages").where({ conversation_id: chat.id, kind: "event" }).orderBy("id")).map((row) => row.body.text);
  const whoseIs = async (name) => String((await knex("bot_routines").join("chat_bots", "chat_bots.id", "bot_routines.chat_bot_id").where("bot_routines.name", name).first("chat_bots.bot_id")).bot_id);

  // Chef leads Kitchen (its first bot), not Garden (Pulse's). Archived: Pulse leads Kitchen, chosen, with Chef's routine there,
  // and Kitchen's people hear of the change and its lines.
  kit.calls.told.length = 0;
  await kit.archive.archiveBot(chef, as("anna"));
  // The chat's news names its home: a page of another home of Anna's leaves it alone.
  assert.deepEqual(kit.calls.told.filter((notice) => notice.event.chatId === kitchen.id), [
    { topic: "bots", keys: [anna], event: { type: "chat", chatId: kitchen.id, change: "members", homeId } },
    { topic: "bots", keys: [anna], event: { type: "messages", chatId: kitchen.id } }
  ]);
  assert.equal(await lead(kitchen), kitchen.chatBotIds.get(pulse));
  assert.equal(await whoseIs("Prices"), pulse, "it runs on, as the new leader's");
  assert.deepEqual(await lines(kitchen), [
    "Pulse leads this chat now: it uses the chat's computer and runs its routines.",
    'The routine "Prices" runs as Pulse now, as it leads this chat.'
  ]);
  assert.equal(await lead(garden), "", "Garden's leader was Pulse all along");
  assert.equal(await whoseIs("Water"), chef, "Chef's routine where it didn't lead stays, paused with it");
  await kit.archive.unarchiveBot(chef, as("anna"));
  assert.equal(await lead(kitchen), kitchen.chatBotIds.get(pulse), "back, Chef doesn't take the lead back");

  // Pulse deleted: Chef, back and first in each chat, leads both, with Pulse's routines there; Otto's place is unchanged.
  await kit.settings.deleteBot(pulse, as("anna"));
  assert.equal(await lead(kitchen), kitchen.chatBotIds.get(chef));
  assert.equal(await whoseIs("Prices"), chef);
  assert.equal(await lead(garden), garden.chatBotIds.get(chef));
  assert.ok(await knex("chat_bots").where({ id: kitchen.chatBotIds.get(otto) }).first());
});

test("the Team list reads the same statements however many bots are archived", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { ben, as, bot } = await seedHome(knex, context);
  const archive = async (count) => {
    for (let index = 0; index < count; index++) await bot(`Old ${index}`, { archived_at: new Date(), archived_by: ben });
  };
  await archive(2);
  const count = async () => queriesDuring(knex, () => kit.botList.listBots(as("anna")));
  const few = await count();
  await archive(10);
  assert.equal(await count(), few);
  const listed = (await kit.botList.listBots(as("anna"))).bots;
  assert.equal(listed.filter((entry) => entry.archivedAt).length, 12);
  assert.deepEqual([...new Set(listed.map((entry) => entry.archivedBy))], ["Test User 2"], "each says Ben, the test database's second user, archived it");
});

test("a deleted bot that was a room's only bot leaves its routines there waiting, paused, for the next bot (D-197)", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, as, bot } = await seedHome(knex, context);
  const solo = await bot("Solo");
  const yard = await seedChat(knex, { homeId, title: "Yard", people: [anna], bots: [solo] });
  const [made] = await knex("bot_routines").insert({
    workspace_id: homeId, chat_bot_id: yard.chatBotIds.get(solo), made_by: anna, name: "Mow", schedule: "every day", instructions: "x", enabled: true
  }).returning("id");
  await kit.settings.deleteBot(solo, as("anna"));
  const row = await knex("bot_routines").where({ id: made.id }).first("chat_bot_id", "conversation_id", "enabled");
  assert.deepEqual(row, { chat_bot_id: null, conversation_id: yard.id, enabled: false }, "kept, with no bot, paused");
});

test("a bot unarchived where another bot led meanwhile doesn't take the lead back, and a leader taken out leaves the next one chosen (D-197)", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, as, bot } = await seedHome(knex, context);
  const [first, second, third] = [await bot("First"), await bot("Second"), await bot("Third")];
  const porch = await seedChat(knex, { homeId, title: "Porch", people: [anna], bots: [first] });
  const lead = async () => String((await knex("conversations").where({ id: porch.id }).first()).lead_chat_bot_id ?? "");
  const seatOf = async (botId) => String((await knex("chat_bots").where({ conversation_id: porch.id, bot_id: botId }).first()).id);

  // First, its only bot, archived: no bot to pass the lead to. Second joins, leads, and has a routine there.
  await kit.archive.archiveBot(first, as("anna"));
  await kit.chats.addBot(porch.id, second, as("anna"));
  await knex("bot_routines").insert({ workspace_id: homeId, chat_bot_id: await seatOf(second), made_by: anna, name: "Sweep", schedule: "every day", instructions: "x" });
  // First back: Second keeps leading, so its routine stays the leader's.
  await kit.archive.unarchiveBot(first, as("anna"));
  assert.equal(await lead(), await seatOf(second), "the one leading is chosen as First comes back");

  // Third joins; Second, the leader, taken out: the next, First, is chosen, so a later change can't move it silently.
  await kit.chats.addBot(porch.id, third, as("anna"));
  await kit.chats.removeBot(porch.id, second, as("anna"));
  assert.equal(await lead(), await seatOf(first));
  const lines = (await knex("messages").where({ conversation_id: porch.id, kind: "event" }).orderBy("id")).map((row) => row.body.text);
  assert.deepEqual(lines, [
    "Test User 1 added Second.",
    "Test User 1 added Third.",
    "Test User 1 removed Second.",
    "First leads this chat now: it uses the chat's computer and runs its routines.",
    'The routine "Sweep" runs as First now, as it leads this chat.'
  ], "the chat hears who leads it now, and whose its routine is");
});
