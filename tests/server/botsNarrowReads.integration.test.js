import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { registerRoutes as registerComputerRoutes } from "../../packages/computer/src/server/registerRoutes.js";
import { registerRoutes as registerFileRoutes } from "../../packages/files/src/server/registerRoutes.js";
import { buildRoomTools } from "../../packages/bots/src/server/roomTools.js";
import { memberOptions, startBotRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { newPeople } from "../support/homes.mjs";
import { queriesDuring, rowsFrom } from "../support/queryCount.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Reads that ask the database for the rows they use, against the disposable test database: a chat's computer reads
// that chat's row, not every chat of the home; a bot asking another by name reads that bot; and the
// home's Files page reads the home's bots alone; a bot's start_room and invite_bot read the bots and people they name. Each answers as before; its cost is counted as the rows the database
// sends back (a page of n rows reads n + 1, to know whether there are more). The group chats' and the notebook's reads
// went with their tables (D-112).

/** A home of its own the test person owns, their request's options in it, and ways to add bots and members to it. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const userId = String((await knex("users").orderBy("id").first("id")).id);
  const [home] = await knex("workspaces")
    .insert({ slug: `narrow-${randomBytes(6).toString("hex")}`, name: "Narrow reads", owner_user_id: userId, is_personal: false })
    .returning("id");
  const homeId = String(home.id);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: userId, role_sid: "owner", status: "active" });
  const people = [];
  context.after(async () => {
    await knex("conversations").where({ workspace_id: homeId }).del();
    await knex("bots").where({ workspace_id: homeId }).del();
    await knex("workspace_memberships").where({ workspace_id: homeId }).del();
    await knex("users").whereIn("id", people).del();
    await knex("workspaces").where({ id: homeId }).del();
    await knex.destroy();
  });
  const records = await startBotRecords(knex, context);
  const bot = async (fields = {}) =>
    (await knex("bots").insert({ made_by: userId, workspace_id: homeId, name: "Bot", color: "#1E86FC", ...fields }).returning("*"))[0];
  /** `count` public chats the person is in, each with `member` in it: the chats' ids, one many-row write per table. */
  const chatsWith = async (member, count) => {
    const chats = (await knex("conversations")
      .insert(Array.from({ length: count }, (_, index) => ({ workspace_id: homeId, kind: "public", title: `Chat ${index}`, made_by: userId })))
      .returning("id")).map((row) => String(row.id));
    await knex("chat_people").insert(chats.map((id) => ({ workspace_id: homeId, conversation_id: id, user_id: userId })));
    await knex("chat_bots").insert(chats.map((id) => ({ workspace_id: homeId, conversation_id: id, bot_id: member.id, position: 0 })));
    return chats;
  };
  /** People of the test's own (newPeople), active members of the home: their ids. */
  const members = async (names) => {
    const ids = await newPeople({ knex }, names);
    people.push(...ids);
    await knex("workspace_memberships").insert(ids.map((id) => ({ workspace_id: homeId, user_id: id, role_sid: "member", status: "active" })));
    return ids;
  };
  return { knex, records, options: memberOptions({ userId, homeId }), bot, chatsWith, members, homeId, userId };
}

/** A route registered by `register`, called as a request in the home with `options`: its answer. */
function routeOf(register, key, options) {
  const route = registeredRoutes(register).get(key);
  assert.ok(route, `${key} is a route`);
  return (params, query = {}) => callRoute(route.handler, { params, query, callOptions: async () => options });
}

test("a chat's computer is found by the chat in the address, reading that chat's row and not every chat of the home", async (context) => {
  const { knex, records, options, bot, chatsWith } = await setup(context);
  const busy = await bot({ name: "Busy" });
  const chats = await chatsWith(busy, 30);
  // A private chat of someone else's in the same home: as if it weren't there.
  const [theirs] = (await knex("conversations").insert({ workspace_id: (await knex("conversations").where({ id: chats[0] }).first()).workspace_id, kind: "private", title: "Theirs" })
    .returning("id")).map((row) => String(row.id));
  const status = routeOf(
    (http) => registerComputerRoutes(http, {
      computer: { status: async (computerId) => ({ state: "asleep", computerId }) },
      files: {},
      records,
      streams: new Set()
    }),
    "GET /api/w/:workspaceSlug/chats/:chatId/computer",
    options
  );

  let found = null;
  const rows = await rowsFrom(knex, "conversations", async () => (found = (await status({ chatId: chats[17] })).body?.computerId));
  assert.equal(found, chats[17], "the chat's own computer (D-197)");
  assert.equal(rows, 1, "the chat asked for, not the home's 31");
  assert.equal(await rowsFrom(knex, "chat_bots", () => status({ chatId: chats[17] })), 0, "and none of the bot's seats");
  for (const chatId of [theirs, "not-a-chat", "999999999"]) {
    assert.deepEqual(await status({ chatId }), { status: 404, body: { error: "That computer isn't here.", code: "computer_not_found" } }, chatId);
  }
});

test("a bot asking another by name reads that bot, in any case, never itself", async (context) => {
  const { knex, records, options, bot } = await setup(context);
  for (let index = 0; index < 30; index += 1) await bot({ name: `Filler ${index}` });
  // A home's 34 bots, the one asked for among them.
  const asker = await bot({ name: "Planner" });
  const twin = await bot({ name: "planner" });
  const builder = await bot({ name: "Builder", color: "#E5484D" });
  const solo = await bot({ name: "Solo" });

  let found = null;
  const rows = await rowsFrom(knex, "bots", async () => (found = await records.directory.botNamed("  bUILDER ", options, { except: asker.id })));
  assert.deepEqual([found?.id, found?.name, found?.color], [String(builder.id), "Builder", "#E5484D"]);
  assert.equal(rows, 1, "the bot asked for, not the home's 34 bots");
  assert.equal((await records.directory.botNamed("PLANNER", options, { except: asker.id }))?.id, String(twin.id), "a namesake, never the asker");
  assert.equal((await records.directory.botNamed("Planner", options, { except: twin.id }))?.id, String(asker.id));
  assert.equal(await records.directory.botNamed("solo", options, { except: solo.id }), null, "only the asker has that name");
  assert.equal(await records.directory.botNamed("Nobody", options, { except: asker.id }), null);
});

test("the home's Files page lists the home's bots alone, with how they look, in one read", async (context) => {
  const { knex, records, options, bot, chatsWith } = await setup(context);
  const made = [await bot({ name: "Ada", color: "#E5484D" }), await bot({ name: "Bo" })];
  for (const member of made) await chatsWith(member, 3);
  const homeBots = routeOf(
    (http) => registerFileRoutes(http, { files: { store: {}, apps: {}, storage: {} }, records, uploads: {} }),
    "GET /api/w/:workspaceSlug/files/bots",
    options
  );
  let answer = null;
  const statements = await queriesDuring(knex, async () => (answer = await homeBots({})));
  assert.deepEqual(answer.body, { bots: made.map((row) => ({ id: String(row.id), name: row.name, color: row.color, shape: row.shape })) });
  assert.equal(statements, 1, "the bots, without their chats, seats or previews");
});

test("start_room and invite_bot find the bots and people they name, in any case, reading those alone", async (context) => {
  const { knex, records, options, bot, members, homeId, userId } = await setup(context);
  // A home of 33 bots and 32 people: the person, Cleo and 30 others.
  for (let index = 0; index < 30; index += 1) await bot({ name: `Filler ${index}` });
  const whiskers = await bot({ name: "Whiskers" });
  const builder = await bot({ name: "Builder" });
  await bot({ name: "Gardener" });
  const people = await members(["Cleo", ...Array.from({ length: 30 }, (_, index) => `Person ${index}`)]);
  const chat = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [userId], bots: [whiskers.id] });
  const seat = { id: String(whiskers.id), name: "Whiskers", user_id: userId, chat_id: chat.id, chat_bot_id: chat.chatBotIds.get(String(whiskers.id)), chat: { id: chat.id, kind: "private" } };
  const asked = [];
  const tools = buildRoomTools({ records, seat, call: options, attempt: async (actionId, args) => (asked.push([actionId, args]), { status: "waiting_for_approval" }) });
  /** The rows `work`'s reads of the bots, the memberships and the people send back. */
  const reads = async (work) => {
    const counts = {};
    counts.bots = await rowsFrom(knex, "bots", async () => {
      counts.workspace_memberships = await rowsFrom(knex, "workspace_memberships", async () => {
        counts.users = await rowsFrom(knex, "users", work);
      });
    });
    return counts;
  };

  const started = await reads(() => tools.startRoom.execute({ title: "Garden", bots: ["  bUILDER "], people: ["cLEO"], brief: "Plan the beds." }));
  const { bots, people: named } = asked.at(-1)[1];
  assert.deepEqual([bots, named.map((person) => person.id)], [[{ id: String(whiskers.id), name: "Whiskers" }, { id: String(builder.id), name: "Builder" }], [userId, people[0]]]);
  assert.equal(named[1].name, "Cleo");
  // The bot named; Cleo's membership, read with her name; and the person's own name, for the card.
  assert.deepEqual(started, { bots: 1, workspace_memberships: 1, users: 2 }, "the bot and person named, not the home's 33 bots and 32 people");

  const invited = await reads(() => tools.inviteBot.execute({ bot: "gARDENER" }));
  assert.deepEqual(asked.at(-1), ["invite_bot", { bot: { id: String((await knex("bots").where({ workspace_id: homeId, name: "Gardener" }).first("id")).id), name: "Gardener" }, reads: "whole" }]);
  // The bot named, and the chat's own bots (Whiskers), whether it's already here.
  assert.equal(invited.bots, 2, "the bot named and the chat's one, not the home's 33");
});
