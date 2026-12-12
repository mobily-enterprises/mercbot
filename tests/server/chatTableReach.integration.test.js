import assert from "node:assert/strict";
import test, { after } from "node:test";
import { startApps } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";

// D-112's one reading rule for a home's private tables (D-138): a bot in a chat writes where everyone who can open it
// reads, so it uses a private table there only when every one of them may read its records, whoever asked. Its data
// tools, its table list, its exports and its watches keep to it; a watch whose chat gains someone who may not stops
// before any record reaches them. On the test database, with the bots' own records of who can open each chat.

// One connection, the bots' records and the apps features started once for the file, stopped after every test's own
// cleanup has run: each test has its own home, people, bot and tables on them.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const records = await startBotRecords(knex, fileCleanup);
const started = await startApps({ knex, records });
fileCleanup.after(() => started.stop());

const NOT_HERE = "Salaries is private, and not everyone who can open this chat may see its records, so you can't use it here: say so, and that it can be used in a chat whose people may all see it.";

/** Pat's home (Pat owns it), Kim and Ann its members; Salaries is readable by Ann alone besides its owners and admins. */
async function payHome(context) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "chat-table-reach", shared: { knex, started } });
  const { userId: pat, workspaceId: homeId, options } = home;
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: pat, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const member = async (name) => {
    const id = String((await knex("users").insert({
      auth_provider: "test", auth_provider_user_sid: `${name}-${stamp}`, email: `${name}-${stamp}@example.com`, username: `${name}${stamp}`, display_name: name
    }).returning("id"))[0].id);
    await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: id, role_sid: "member", status: "active" });
    cleanup.after(() => knex("users").where({ id }).del());
    return id;
  };
  const kim = await member("Kim");
  const ann = await member("Ann");
  const [bot] = await knex("bots").insert({ made_by: pat, workspace_id: homeId, name: "Penny", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  cleanup.after(() => knex("bots").where({ id: botId }).del());
  const owner = { type: "person", id: pat, name: "Pat" };
  const { registry, gate } = home.apps;
  await registry.createTable(owner, { key: "salaries", fields: [{ key: "label", type: "text" }, { key: "amount", type: "money" }] }, options);
  await registry.chooseAccess(owner, "salaries", { read: "people", change: "managers", people: [ann] }, options);
  await registry.createTable(owner, { key: "notes", fields: [{ key: "text", type: "text" }] }, options);
  await gate.create(home.ctx(owner), "salaries", { label: "Sam's pay", amount: 500000 });
  /** A chat with Penny in it: its id and Penny's seat. */
  const chatWith = async (chat) => {
    const made = await seedChat(knex, { homeId, bots: [botId], ...chat });
    return { chatId: made.id, chatBotId: made.chatBotIds.get(botId) };
  };
  /** Penny's tools in a chat, working for Pat; as the home's Builder with `isBuilder`. */
  const penny = ({ chatId, chatBotId }, { isBuilder = false } = {}) => buildAppTools({
    apps: home.apps, directory: records.directory, call: options, botId, chatBotId, userId: pat, isBuilder,
    after: [], attempted: [], via: null, postLead: async () => {}, attempt: async () => ({}),
    fileAt: async () => { throw new Error("No files here."); },
    writeFile: async () => {},
    chatReaders: () => records.directory.chatReaders(chatId, options)
  });
  return { knex, home, records, pat, kim, ann, homeId, botId, chatWith, penny };
}

test("in a chat someone may open who may not read a private table, a bot neither lists, reads, exports nor watches it", async (context) => {
  const { pat, kim, chatWith, penny } = await payHome(context);
  for (const chat of [{ kind: "private", people: [pat, kim] }, { kind: "public", people: [pat] }]) {
    const tools = penny(await chatWith(chat));
    const listed = (await tools.dataTables.execute({}, {})).tables.map((table) => table.table);
    assert.deepEqual(listed, ["notes"], `${chat.kind}: the table list leaves it out`);
    assert.deepEqual(await tools.dataQuery.execute({ table: "salaries" }, {}), { error: NOT_HERE }, chat.kind);
    assert.deepEqual(await tools.dataCreate.execute({ table: "salaries", values: { label: "Kim's pay" } }, {}), { error: NOT_HERE }, chat.kind);
    assert.deepEqual(await tools.dataExport.execute({ table: "salaries" }, {}), { error: NOT_HERE }, chat.kind);
    assert.deepEqual(await tools.watchCreate.execute({ name: "Pay", table: "salaries", on: "any", instructions: "Tell us" }, {}), {
      error: "Salaries is private, and not everyone who can open this chat may see its records: a watch here would show them to them."
    }, chat.kind);
    assert.equal((await tools.dataQuery.execute({ table: "notes" }, {})).total, 0, "an open table is used as ever");
  }
});

test("in a chat whose every person may read a private table, the bot uses it for the person it helps", async (context) => {
  const { pat, ann, chatWith, penny } = await payHome(context);
  for (const chat of [{ kind: "private", people: [pat] }, { kind: "private", people: [pat, ann] }]) {
    const tools = penny(await chatWith(chat));
    assert.deepEqual((await tools.dataTables.execute({}, {})).tables.map((table) => table.table).sort(), ["notes", "salaries"]);
    assert.equal((await tools.dataQuery.execute({ table: "salaries" }, {})).total, 1);
    assert.equal((await tools.watchCreate.execute({ name: "Pay", table: "salaries", on: "create", instructions: "Tell us" }, {})).status, "watching");
  }
});

test("a watch on a private table whose chat gains someone who may not read it stops before any record reaches the chat", async (context) => {
  const { knex, home, pat, kim, homeId, chatWith, penny } = await payHome(context);
  const seat = await chatWith({ kind: "private", people: [pat] });
  await earlierTransactionsEnded(knex);
  const made = await penny(seat).watchCreate.execute({ name: "Pay", table: "salaries", on: "create", instructions: "Tell us the new pay" }, {});
  assert.equal(made.status, "watching");
  await knex("chat_people").insert({ conversation_id: seat.chatId, workspace_id: homeId, user_id: kim });
  await home.apps.gate.create(home.ctx({ type: "person", id: pat, name: "Pat" }), "salaries", { label: "Kim's pay", amount: 450000 });
  await earlierTransactionsEnded(knex);
  while (await home.apps.watches.evaluateOnce());
  assert.deepEqual(await knex("app_jobs").where({ watch_id: made.watch.id }).pluck("prompt"), [], "no task carries the record");
  assert.equal((await knex("app_watches").where({ id: made.watch.id }).first("enabled")).enabled, false, "the watch is paused");
  const [listed] = await home.apps.watches.list({ chatBotId: seat.chatBotId }, home.options);
  assert.deepEqual([listed.pauseReason, listed.pausedWhy], [
    "table_private",
    "Mercbot paused it: someone in this chat may not see Salaries, so its records can't be shown here."
  ], "where watches are listed, it says why");
});

const DATA = (value) => JSON.parse(value.split("\n")[1]);
const PAY_SCREEN = { home: "list", screens: { list: { content: [{ type: "records", kind: "list", from: "salaries", title: "=row.label", open: false, add: false, empty: "Nothing here yet." }] } } };
const PAY_VIEW = { data: { pay: { from: "salaries" } }, content: [{ type: "table", rows: "=data.pay", columns: [{ label: "Pay", value: "=row.label" }], empty: "No pay yet." }] };

/**
 * Around Salaries: Staff with a roll-up of their pay and a calculated field from it, Reviews linking to a pay record,
 * the published app Payroll whose tool reads Salaries, and the draft app Pay list whose screen lists it. Penny is the
 * Builder here, so she calls any app's tools and tries any draft.
 */
async function payAround({ home, pat }) {
  const { registry, gate, apps, scripts } = home.apps;
  const { options } = home;
  const owner = { type: "person", id: pat, name: "Pat" };
  const ctx = home.ctx(owner);
  await registry.createTable(owner, { key: "staff", fields: [{ key: "name", type: "text" }] }, options);
  await registry.addField(owner, "salaries", { key: "staff", type: "link", target: "staff" }, options);
  await registry.addField(owner, "staff", { key: "pay", type: "money", rollup: { from: "salaries", link: "staff", measure: "sum", field: "amount" } }, options);
  await registry.addField(owner, "staff", { key: "pay_units", type: "number", formula: "=pay / 100.0" }, options);
  await registry.createTable(owner, { key: "reviews", fields: [{ key: "text", type: "text" }, { key: "pay", type: "link", target: "salaries" }] }, options);
  const sam = await gate.create(ctx, "staff", { name: "Sam" });
  const [pay] = (await gate.read(ctx, "salaries", {})).records;
  const staffField = (await registry.loadTables(options)).find((table) => table.key === "salaries").fields.find((field) => field.key === "staff").id;
  await gate.update(ctx, "salaries", pay.id, { [staffField]: sam.id });
  await gate.create(ctx, "reviews", { text: "Fine", pay: pay.id });
  await apps.createApp(owner, { name: "Payroll" }, options);
  const script = {
    key: "pay_labels",
    kind: "source",
    summary: "The pay tool",
    settings: { tool: { description: "Every pay record's label", input: {} } },
    code: "async function main() { return (await records.list('salaries')).map((record) => record.label) }",
    tests: [{ name: "none", input: {}, records: { salaries: [] }, expect: [] }]
  };
  assert.deepEqual((await scripts.save(owner, "payroll", script, options)).errors, []);
  assert.deepEqual((await apps.saveDraft(owner, "payroll", { home: "main", screens: { main: { content: [{ type: "text", value: "Pay" }] } } }, "", options)).errors, []);
  await apps.publish(owner, "payroll", {}, options);
  const list = await apps.createApp(owner, { name: "Pay list" }, options);
  assert.deepEqual((await apps.saveDraft(owner, list.slug, PAY_SCREEN, "", options)).errors, []);
  return { listSlug: list.slug };
}

/** What Penny, the Builder in the chat, gets from Salaries by every way around it. */
async function whatPennyGets(tools, listSlug) {
  const staff = DATA((await tools.dataQuery.execute({ table: "staff" }, {})).records);
  const reviews = DATA((await tools.dataQuery.execute({ table: "reviews" }, {})).records);
  const called = await tools.appCall.execute({ app: "payroll", tool: "pay_labels" }, {});
  const tried = await tools.appTry.execute({ slug: listSlug }, {});
  const viewed = await tools.viewSave.execute({ title: "Pay", summary: "Every pay record", definition: PAY_VIEW }, {});
  return {
    rollup: staff.map((record) => [record.pay, record.pay_units]),
    label: reviews.map((record) => record.pay),
    called: called.error ?? DATA(called.result),
    tried: tried.shown.queryErrors ?? tried.shown.parts[0].items.map((item) => item.title),
    viewed: viewed.problems ?? viewed.checked
  };
}

test("in a public room where a member may not read a private table, a bot's links, roll-ups, app tools, tryouts and views show nothing of it", async (context) => {
  const made = await payHome(context);
  const { pat, chatWith, penny } = made;
  const { listSlug } = await payAround(made);
  const tools = penny(await chatWith({ kind: "public", people: [pat] }), { isBuilder: true });
  assert.deepEqual(await whatPennyGets(tools, listSlug), {
    rollup: [[null, null]],
    label: [null],
    called: `Something went wrong in “The pay tool”: ${NOT_HERE}`,
    tried: [{ query: "salaries_shown", error: NOT_HERE }],
    viewed: [`Query pay: ${NOT_HERE}`]
  });
});

test("in a chat whose every person may read a private table, a bot's links, roll-ups, app tools, tryouts and views show it", async (context) => {
  const made = await payHome(context);
  const { pat, ann, chatWith, penny } = made;
  const { listSlug } = await payAround(made);
  const tools = penny(await chatWith({ kind: "private", people: [pat, ann] }), { isBuilder: true });
  assert.deepEqual(await whatPennyGets(tools, listSlug), {
    rollup: [[500000, 5000]],
    label: ["Sam's pay"],
    called: ["Sam's pay"],
    tried: ["Sam's pay"],
    viewed: "All its data loads."
  });
});
