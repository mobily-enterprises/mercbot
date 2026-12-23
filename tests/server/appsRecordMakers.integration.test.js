import assert from "node:assert/strict";
import test, { after } from "node:test";
import { buildAppTools, manyRecords } from "../../packages/bots/src/server/appTools.js";
import { ACTIONS } from "../../packages/bots/src/server/botActions.js";
import { appsHome } from "../support/appsHome.mjs";
import { startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { testBot } from "../support/homes.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// One connection pool for the file, closed after every test's own cleanup has run.
const knex = await connectTestDatabase();
after(() => knex.destroy());

// Who added a home's records, as a bot's card of many records names them (gate.makers, D-311): the person who made
// each, or the person a bot or script made it for, read from its creation in the home's trail, in the same statements
// for 50 records as for one. A bot's step that passes 5 records of a shared table changes none of them on the database,
// and the card's yes makes them all (D-311, bug 64).

/** A home whose owner is its member, Pat, and whose other member is Priya, another person of the test database, with Shopping. */
async function home(context, slug) {
  const h = await appsHome(context, { slug });
  const priya = String((await h.knex("users").whereNot({ id: h.userId }).orderBy("id").first("id"))?.id ?? "");
  assert.ok(priya, "the test database needs a second user row");
  await h.knex("workspace_memberships").insert([
    { workspace_id: h.workspaceId, user_id: h.userId, role_sid: "owner", status: "active" },
    { workspace_id: h.workspaceId, user_id: priya, role_sid: "member", status: "active" }
  ]);
  const pat = { type: "person", id: h.userId, name: "Pat" };
  await h.apps.registry.createTable(pat, { key: "shopping", fields: [{ key: "item", type: "text" }] }, h.options);
  return { ...h, pat, priya };
}

const nameOf = async (h, id) => {
  const user = await h.knex("users").where({ id }).first("display_name", "email");
  return user.display_name || user.email;
};

test("who added each record is the person who made it, or the one a bot made it for, and none for a bot's own", async (context) => {
  const h = await home(context, "apps-record-makers");
  // A bot working for Priya (her call), and one a home's job runs for nobody.
  const forPriya = { options: h.memberOptions(h.priya, h.workspace), actor: { type: "bot", id: "3", name: "Ada" }, via: { kind: "chat", botId: "3" } };
  const forNobody = { options: h.job, actor: { type: "bot", id: "3", name: "Ada" }, via: { kind: "watch", botId: "3" } };
  const milk = await h.apps.gate.create(h.ctx(h.pat), "shopping", { item: "Milk" });
  const eggs = await h.apps.gate.create(forPriya, "shopping", { item: "Eggs" });
  const tea = await h.apps.gate.create(forNobody, "shopping", { item: "Tea" });
  await h.apps.gate.update(forPriya, "shopping", milk.id, { item: "Oat milk" });
  const makers = await h.apps.gate.makers(h.ctx(h.pat), "shopping", [milk.id, eggs.id, tea.id]);
  assert.deepEqual(Object.fromEntries(makers), {
    [milk.id]: { id: h.userId, name: await nameOf(h, h.userId) },
    [eggs.id]: { id: h.priya, name: await nameOf(h, h.priya) }
  });
});

test("reading who added 50 records takes the statements reading who added one does", async (context) => {
  const h = await home(context, "apps-record-makers-reads");
  const made = await h.apps.gate.createMany(h.ctx(h.pat), "shopping", Array.from({ length: 50 }, (_, index) => ({ item: `Item ${index}` })));
  const statements = (records) => queriesDuring(h.knex, () => h.apps.gate.makers(h.ctx(h.pat), "shopping", records.map((record) => record.id)));
  const one = await statements(made.slice(0, 1));
  assert.equal(await statements(made), one);
});

/**
 * Bot 3's data tools for Pat in the home, over the real data gate: its card of many records is pushed under the reply
 * (`after`) as asking first pushes it (botTools.js), and the bot is told it waits.
 */
function botTools(h) {
  const after = [];
  const call = h.options;
  const directory = { findBot: async () => ({ name: "Ada" }) };
  const actor = async () => ({ type: "bot", id: "3", name: "Ada" });
  const ctx = async () => ({ options: call, actor: await actor(), via: { kind: "chat", botId: "3" } });
  const waitsForOk = async (actionId, args) => {
    after.push({ kind: "choice", body: { purpose: "approval", question: ACTIONS[actionId].question(args), action: { id: actionId, args } } });
    return { status: "waiting_for_approval", note: "" };
  };
  const many = manyRecords({ gate: h.apps.gate, ctx, actor, after, waitsForOk, userId: h.userId });
  const tools = buildAppTools({
    apps: h.apps, directory, call, botId: "3", chatBotId: null, userId: h.userId, isBuilder: false, after, attempted: [],
    via: { kind: "chat", botId: "3" }, postLead: async () => {}, attempt: async () => ({}), waitsForOk, many
  });
  return { tools, after, call };
}

/**
 * A shopping list of 6 things, a quantity each, and a bot's step of 6 changes at once, as the AI SDK runs a step's calls
 * together: the first 4 put away, the fifth's quantity set to 7, the sixth put away. Answers the records' ids, as they
 * were before the step, and the card it asked.
 */
async function sixChanges(h) {
  await h.apps.registry.addField(h.pat, "shopping", { key: "qty", type: "number" }, h.options);
  const made = await h.apps.gate.createMany(h.ctx(h.pat), "shopping", ["Milk", "Eggs", "Tea", "Rice", "Bread", "Jam"].map((item) => ({ item, qty: 1 })));
  const ids = made.map((record) => record.id);
  const before = await records(h, ids);
  const { tools, after, call } = botTools(h);
  const told = await Promise.all(ids.map((id, index) => (index === 4
    ? tools.dataUpdate.execute({ table: "shopping", id, values: { qty: 7 } })
    : tools.dataMarkObsolete.execute({ table: "shopping", id }))));
  assert.deepEqual(told.map((answer) => answer.status), Array(6).fill("waiting_for_approval"));
  return { ids, before, after, call };
}
/** The records as the database holds them now, put away or not. */
const records = (h, ids) => Promise.all(ids.map((id) => h.apps.gate.get(h.ctx(h.pat), "shopping", id)));
/** Each record's quantity and whether it's put away. */
const states = async (h, ids) => {
  const { table } = await h.apps.gate.tableFor("shopping", h.options);
  const qty = table.fields.find((field) => field.key === "qty").id;
  return (await records(h, ids)).map((record) => [record[qty], record.obsolete]);
};

test("a bot's step of 6 changes of a shared list at once leaves every record on the database as it was", async (context) => {
  const h = await home(context, "apps-many-held");
  const { ids, before } = await sixChanges(h);
  assert.deepEqual(await records(h, ids), before);
});

test("the card of a bot's step of 6 changes names each record by its title on the database", async (context) => {
  const h = await home(context, "apps-many-held-titles");
  const { after } = await sixChanges(h);
  assert.deepEqual(after.map((card) => card.body.question), ["Shall I change 6 records of Shopping: Milk, Eggs, Tea, Rice, Bread and 1 more?"]);
});

test("the card of a bot's step of 6 changes makes all six on the database once the person says yes", async (context) => {
  const h = await home(context, "apps-many-held-yes");
  const { ids, after, call } = await sixChanges(h);
  const { action } = after[0].body;
  const said = await ACTIONS[action.id].run({ apps: h.apps, call, chatReaders: null }, action.args);
  assert.equal(said.body.text, "Changed 6 records of Shopping");
  assert.deepEqual(await states(h, ids), [[1, true], [1, true], [1, true], [1, true], [7, false], [1, true]]);
});

/**
 * A bot of the test database's first person in its own chat, a many-records card of it (the 8 put-aways of bug 64), the
 * chat's turns over a stand-in gate keeping each write in `wrote`, and `answer`, the person's answer on that card.
 */
async function cardOfEight(context, name) {
  const userId = (await knex("users").orderBy("id").first())?.id;
  assert.ok(userId, "the test database needs a user row");
  const bot = await testBot(knex, userId, { name });
  context.after(async () => {
    await knex("bots").where({ id: bot.id }).del();
  });
  const wrote = [];
  const gate = {
    markObsolete: async (_ctx, table, id) => wrote.push(["away", table, String(id)]),
    update: async (_ctx, table, id) => wrote.push(["update", table, String(id)])
  };
  const bots = (await startChatTurns(context, { apps: { gate } })).turns;
  const changes = Array.from({ length: 8 }, (_, index) => ({ id: String(index + 1), obsolete: true, title: `Thing ${index + 1}` }));
  const args = { table: "shopping", tableName: "Shopping", changes, as: { type: "bot", id: String(bot.id), name } };
  const [card] = await knex("messages").insert({
    workspace_id: bot.workspace_id, author_bot_id: bot.id, conversation_id: bot.conversation_id, kind: "choice", role: "bot",
    body: {
      purpose: "approval", question: ACTIONS.change_many_records.question(args), options: ["Go ahead", "Don't do it"], multi: false,
      chosen: null, action: { id: "change_many_records", args }, for: { id: String(userId), name: "Pat" }
    }
  }).returning("*");
  const answer = (pick) => bots.chat.answerChoice(bot.conversation_id, String(card.id), [pick], memberOptions({ userId, homeId: bot.workspace_id }));
  return { answer, wrote };
}

test("the person's Don't do it on a many-records card changes none of its records", async (context) => {
  const { answer, wrote } = await cardOfEight(context, "Declined");
  await answer("Don't do it");
  assert.deepEqual(wrote, []);
});

test("the person's Go ahead on a many-records card puts away every record it lists", async (context) => {
  const { answer, wrote } = await cardOfEight(context, "Approved");
  await answer("Go ahead");
  assert.deepEqual(wrote, Array.from({ length: 8 }, (_, index) => ["away", "shopping", String(index + 1)]));
});

/**
 * The catalog's shopping list (shopping_wants, whose take-off field is "removed" and finished field "done", D-311) with
 * 4 things Priya added: 2 still to buy (Milk ticked no, Eggs never ticked either way), Tea bought ("done" ticked) and
 * Jam he took off already.
 */
async function priyaList(h) {
  const priya = { options: h.memberOptions(h.priya, h.workspace), actor: { type: "bot", id: "3", name: "Ada" }, via: { kind: "chat", botId: "3" } };
  await h.apps.registry.createTable(h.pat, {
    key: "shopping_wants",
    label: "Shopping list",
    fields: [{ key: "name", type: "text" }, { key: "done", type: "yesno" }, { key: "removed", type: "yesno" }]
  }, h.options);
  const things = [{ name: "Milk", removed: false }, { name: "Eggs" }, { name: "Tea", done: true }, { name: "Jam", removed: true }];
  const made = [];
  for (const values of things) made.push(await h.apps.gate.create(priya, "shopping_wants", values));
  return made.map((record) => record.id);
}

test("a bot's step ticking off every thing on Priya's shopping list changes none of them on the database and asks", async (context) => {
  const h = await home(context, "apps-many-take-off");
  const [milk, eggs, tea, jam] = await priyaList(h);
  const { tools, after } = botTools(h);
  await Promise.all([milk, eggs, tea].map((id) => tools.dataUpdate.execute({ table: "shopping_wants", id, values: { removed: true } })));
  const { table } = await h.apps.gate.tableFor("shopping_wants", h.options);
  const removed = table.fields.find((field) => field.key === "removed").id;
  const now = await Promise.all([milk, eggs, tea, jam].map((id) => h.apps.gate.get(h.ctx(h.pat), "shopping_wants", id)));
  assert.deepEqual(now.map((record) => record[removed] ?? null), [false, null, null, true]);
  assert.deepEqual(after.map((card) => card.body.question), [
    `Shall I take 3 things off Shopping list, 3 added by ${await nameOf(h, h.priya)}: Milk, Eggs and Tea, leaving it empty?`
  ]);
});

test("a bot's step ticking off the things still to buy on Priya's shopping list asks, as the bought ones are off it too", async (context) => {
  const h = await home(context, "apps-many-take-off-bought");
  const [milk, eggs] = await priyaList(h);
  const { tools, after } = botTools(h);
  const told = await Promise.all([milk, eggs].map((id) => tools.dataUpdate.execute({ table: "shopping_wants", id, values: { removed: true } })));
  assert.deepEqual(told.map((answer) => answer.status), ["waiting_for_approval", "waiting_for_approval"]);
  assert.deepEqual(after.map((card) => card.body.question), [
    `Shall I take 2 things off Shopping list, 2 added by ${await nameOf(h, h.priya)}: Milk and Eggs, leaving it empty?`
  ]);
});

test("a thing whose take-off field was never ticked either way is still on the list, so ticking off the rest doesn't ask", async (context) => {
  const h = await home(context, "apps-many-take-off-open");
  const [milk, , tea] = await priyaList(h);
  const { tools, after } = botTools(h);
  const told = await Promise.all([milk, tea].map((id) => tools.dataUpdate.execute({ table: "shopping_wants", id, values: { removed: true } })));
  assert.deepEqual(told.map((answer) => answer.status), ["changed", "changed"]);
  assert.deepEqual(after, []);
});
