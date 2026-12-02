import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { registerRoutes as registerComputerRoutes } from "../../packages/computer/src/server/registerRoutes.js";
import { registerRoutes as registerFileRoutes } from "../../packages/files/src/server/registerRoutes.js";
import { memberOptions, startBotRecords } from "../support/botRecords.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Reads that ask the database for the rows they use, against the disposable test database: a chat's computer reads
// that chat's row, not every chat of the home; a bot asking another by name reads that bot; and the
// home's Files page reads the home's bots alone. Each answers as before; its cost is counted as the rows the database
// sends back (a page of n rows reads n + 1, to know whether there are more). The group chats' and the notebook's reads
// went with their tables (D-112).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** How many rows the database sends back, while `work` runs, for the statements that read `table`. */
async function rowsFrom(knex, table, work) {
  const reads = new RegExp(`from "${table}"`, "u");
  let rows = 0;
  const counted = (response, query) => {
    if (reads.test(String(query?.sql || ""))) rows += Array.isArray(response) ? response.length : response?.rows?.length ?? 0;
  };
  knex.on("query-response", counted);
  try {
    await work();
  } finally {
    knex.removeListener("query-response", counted);
  }
  return rows;
}

/** A home of its own the test person owns, their request's options in it, and a way to add bots to it. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const userId = String((await knex("users").orderBy("id").first("id")).id);
  const [home] = await knex("workspaces")
    .insert({ slug: `narrow-${randomBytes(6).toString("hex")}`, name: "Narrow reads", owner_user_id: userId, is_personal: false })
    .returning("id");
  const homeId = String(home.id ?? home);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: userId, role_sid: "owner", status: "active" });
  context.after(async () => {
    await knex("conversations").where({ workspace_id: homeId }).del();
    await knex("bots").where({ workspace_id: homeId }).del();
    await knex("workspace_memberships").where({ workspace_id: homeId }).del();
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
      .returning("id")).map((row) => String(row.id ?? row));
    await knex("chat_people").insert(chats.map((id) => ({ workspace_id: homeId, conversation_id: id, user_id: userId })));
    await knex("chat_bots").insert(chats.map((id) => ({ workspace_id: homeId, conversation_id: id, bot_id: member.id, position: 0 })));
    return chats;
  };
  return { knex, records, options: memberOptions({ userId, homeId }), bot, chatsWith };
}

/** A route registered by `register`, called as a request in the home with `options`: its answer. */
function routeOf(register, key, options) {
  const routes = new Map();
  register({ router: { register: (method, path, _options, handler) => routes.set(`${method} ${path}`, handler) } });
  const handler = routes.get(key);
  assert.ok(handler, `${key} is a route`);
  return async (params, query = {}) => {
    const answer = {};
    const reply = {
      code(status) {
        answer.status = status;
        return reply;
      },
      send(sent) {
        answer.body = sent;
        return reply;
      }
    };
    await handler({ params, query, callOptions: async () => options }, reply);
    return answer;
  };
}

test("a chat's computer is found by the chat in the address, reading that chat's row and not every chat of the home", async (context) => {
  const { knex, records, options, bot, chatsWith } = await setup(context);
  const busy = await bot({ name: "Busy" });
  const chats = await chatsWith(busy, 30);
  // A private chat of someone else's in the same home: as if it weren't there.
  const [theirs] = (await knex("conversations").insert({ workspace_id: (await knex("conversations").where({ id: chats[0] }).first()).workspace_id, kind: "private", title: "Theirs" })
    .returning("id")).map((row) => String(row.id ?? row));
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
