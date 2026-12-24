import assert from "node:assert/strict";
import { mkdtemp, open as openHandle, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { APP_ACTIONS, buildAppTools, manyRecords } from "../../packages/bots/src/server/appTools.js";
import { ACTIONS } from "../../packages/bots/src/server/botActions.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { dataOnly } from "../../packages/apps/src/shared/index.js";
import { createBulkData, wherePlan } from "../../packages/bots/src/server/bulkData.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// A bot reads a table's records with data_query (D-35, D-183): one page, so its description says how many it answers,
// that its answer has the whole count, and what to do when that is more; its filters match records by id as scripts'
// do (D-166). A bot changing more than 5 records of a table the home shares in one reply, or emptying a list, waits for
// the person's OK on a card listing them, which makes the changes once they say yes (D-311). The data gate is a stand-in
// keeping each change; approvals answer as auto-review does with no rules (only a reversible action goes ahead).
const TABLE = {
  id: "t_deals",
  key: "deals",
  label: "Deals",
  fields: [{ id: "f_title", key: "title", label: "Title", type: "text" }, { id: "f_amount", key: "amount", label: "Amount", type: "money" }]
};

test("data_query says it answers 20 records unless limit says, at most 50, with the total, and what to do past it", () => {
  const tools = buildAppTools({ apps: { gate: {}, watches: {} }, directory: {}, call: {}, botId: "1", via: { kind: "chat", botId: "1" }, after: [], attempted: [] });
  assert.equal(tools.dataQuery.description,
    "Read records of a table, newest page first: 20 records unless limit says, at most 50. " +
    "The answer has total: how many records match, of which these are the first. When total is more than the records " +
    "answered, narrow the where, or use data_export for them all. Optional where is a formula over field names, e.g. " +
    'status == "Won" && amount >= 100000.0 (money in cents), or id in ["12", "15"] for records by id.');
});

test("a bot's where matches records by id, as scripts' do: ==, != or in, and nothing else of an id", () => {
  assert.deepEqual(wherePlan(TABLE, 'id in ["12", "15"]').plan.plan, { kind: "in", field: { name: "id", lower: false }, value: '["12", "15"]' });
  assert.deepEqual(wherePlan(TABLE, 'id == "12" && amount > 100.0').plan.plan, {
    kind: "and",
    items: [
      { kind: "compare", op: "=", field: { name: "id", lower: false }, value: '"12"' },
      { kind: "compare", op: ">", field: { name: "f_amount", lower: false }, value: "100.0" }
    ]
  });
  assert.deepEqual(wherePlan(TABLE, 'id != "12"').plan.plan, { kind: "compare", op: "<>", field: { name: "id", lower: false }, value: '"12"' });
  assert.deepEqual(wherePlan(TABLE, 'id > "12"'), { error: 'A record\'s id is matched with ==, != or in, like id in ["12", "15"] or id == "12".' });
});

// A filter naming a field the table hasn't is refused naming that field and the ones it has, as a sort is: a filter, not a
// formula, and never a field left for the bot to guess.
test("a bot's filter on a field the table hasn't names that field and the ones it may filter on", () => {
  assert.deepEqual(wherePlan(TABLE, 'titel == "x"'), { error: 'deals has no field "titel" to filter on. Filter on one of title or amount.' });
  assert.deepEqual(wherePlan(TABLE, 'title == "price" && titel == "x"'), { error: 'deals has no field "titel" to filter on. Filter on one of title or amount.' },
    "a word in quotes isn't a field");
});

// Bot 3's turn for person 7 in its private chat 5 of home 1, its seat there 11.
const SEAT = Object.freeze({ id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } });
const DEALS = Object.freeze({ ...TABLE, titleFieldId: "f_title" });
// A shopping list as the catalog's (shopping_wants, D-311): ticking "removed" takes a thing off it, "done" marks it bought.
const SHOPPING = Object.freeze({
  id: "t_shopping", key: "shopping_wants", label: "Shopping list", titleFieldId: "f_title",
  fields: [{ id: "f_title", key: "name", type: "text" }, { id: "f_done", key: "done", type: "yesno" }, { id: "f_removed", key: "removed", type: "yesno" }]
});
// A home's own table, not the catalog's, with a yes/no field of the same name: it declares no list fields.
const CHORES = Object.freeze({
  id: "t_chores", key: "chores", label: "Chores", titleFieldId: "f_title",
  fields: [{ id: "f_title", key: "title", type: "text" }, { id: "f_removed", key: "removed", type: "yesno" }]
});
const OWN_NOTES = Object.freeze({
  id: "t_notes", key: "notes", label: "Notes", titleFieldId: "f_title",
  fields: [{ id: "f_title", key: "title", type: "text" }, { id: "f_whose", key: "whose", type: "person", options: { owner: true } }]
});

/**
 * Bot 3's turn over a data gate holding `open` records of deals (ids "1"…, titled "Deal 1"…, in `records`, which its
 * changes and put-aways change) and of notes, keeping each change made in `made` and the name of each gate call in
 * `calls`; `makers` says who added which deal (by id, person 7 the rest); a CSV file at /files/chat/deals.csv holds
 * `csv`, in a folder of the test's own. Its command line is a stand-in whose every command posts its script, a CSV, to
 * mercbot-data's change of the table `commanded` (deals unless said), keeping the answer in `answers`.
 */
async function dataTurn(context, { open = 20, csv = "", makers = {}, rules = null, named = "Deal", commanded = "deals" } = {}) {
  const made = [];
  const calls = [];
  const tables = { deals: DEALS, notes: OWN_NOTES, shopping_wants: SHOPPING, chores: CHORES };
  const records = Array.from({ length: open }, (_, index) => ({ id: String(index + 1), obsolete: false, f_title: `${named} ${index + 1}`, f_amount: null }));
  const recordOf = (id) => records.find((record) => record.id === String(id));
  /** A table's field ids by the names a change gives (its keys, or its ids). */
  const fieldIds = (table) => {
    const { fields } = Object.values(tables).find((each) => each.key === table || each.id === table);
    return new Map(fields.flatMap((field) => [[field.key, field.id], [field.id, field.id]]));
  };
  const gate = {
    tableFor: async (name) => ({ table: tables[name] }),
    tableAs: async (_ctx, name) => ({ table: tables[name] }),
    canReach: async () => true,
    get: async (_ctx, _table, id) => ({ ...recordOf(id) }),
    getMany: async (_ctx, _table, wanted) => new Map(wanted.filter(recordOf).map((id) => [String(id), { ...recordOf(id) }])),
    read: async (_ctx, _table, { page, where }) => {
      // The filters the counter asks for: a list's open things, none of whose list fields (`removed != true && …`) is
      // ticked, among records by id or not; a page of at most 50, and at most 100 ids an `id in`, as the gate answers a
      // bot (sqlPlan.js MAX_IDS).
      const matches = (plan, record) => {
        if (plan.kind === "and") return plan.items.every((item) => matches(item, record));
        if (plan.kind === "or") return plan.items.some((item) => matches(item, record));
        if (plan.kind === "not") return !matches(plan.item, record);
        if (plan.kind === "in" && plan.field.name === "id") {
          // A list written in the formula, or one of the where's values it names ("away.ids0").
          const listed = plan.value.startsWith("[") ? JSON.parse(plan.value) : plan.value.split(".").reduce((at, key) => at?.[key], where.values);
          if (listed.length > 100) throw Object.assign(new Error("id in takes at most 100 ids."), { statusCode: 400, code: "apps_ids_too_many" });
          return listed.includes(record.id);
        }
        if (plan.kind === "compare" && plan.op === "<>" && plan.value === "true") return record[plan.field.name] !== true;
        throw new Error(`An unexpected filter: ${JSON.stringify(plan)}`);
      };
      const left = records.filter((record) => !record.obsolete && (!where || matches(where.plan, record)));
      const size = Math.min(page.size, 50);
      const from = (Math.max(Number(page.number) || 1, 1) - 1) * size;
      return { records: left.slice(from, from + size), total: left.length };
    },
    update: async (_ctx, table, id, values) => {
      made.push(["update", id, table, values]);
      const ids = fieldIds(table);
      for (const [name, value] of Object.entries(values)) recordOf(id)[ids.get(name)] = value;
      return { ...recordOf(id) };
    },
    create: async (_ctx, table, values) => (made.push(["add", null, table, values]), { id: "99", f_title: values.title }),
    attachFile: async (_ctx, table, id) => (made.push(["attach", id, table]), { ...recordOf(id) }),
    markObsolete: async (_ctx, table, id) => {
      made.push(["away", id, table]);
      recordOf(id).obsolete = true;
    },
    changeRecords: async (_ctx, _table, rows, { dryRun }) => {
      // A file's change takes a moment, as the database's does, so other calls of the reply run meanwhile.
      await new Promise((resolve) => setImmediate(resolve));
      if (!dryRun) made.push(...rows.map((row) => ["csv", row.id]));
      return dryRun ? { changed: 0, obsolete: 0, checked: rows.length, errors: [] } : { changed: rows.length, obsolete: 0, errors: [] };
    },
    makers: async (_ctx, _table, ids) => new Map(ids.map((id) => [String(id), makers[id] || { id: "7", name: "Pat" }]))
  };
  for (const [name, call] of Object.entries(gate)) gate[name] = (...args) => (calls.push(name), call(...args));
  const folder = await mkdtemp(path.join(os.tmpdir(), "mercbot-many-records-"));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const real = path.join(folder, "deals.csv");
  await writeFile(real, csv);
  const shown = { "/files/chat/deals.csv": "chat", "/files/shared/deals.csv": "shared" };
  const found = async (wanted) => (shown[wanted] ? { real, folder: shown[wanted], stat: await stat(real) } : null);
  // A bot's file as the store finds it, and as its data tools read it: opened (files.store.openFile), its handle theirs to close.
  const store = {
    existingFile: async (_place, wanted) => found(wanted),
    openFile: async (_place, wanted) => (shown[wanted] ? { ...(await found(wanted)), handle: await openHandle(real) } : null)
  };
  const approvals = { decide: async (_action, { reversible }) => rules || (reversible ? "allow" : "ask") };
  const apps = { gate, registry: { loadTables: async () => Object.values(tables) } };
  const answers = [];
  const shell = {
    available: () => true,
    start: async ({ script, data }) => {
      answers.push(await data.handle({ method: "POST", path: `/tables/${commanded}/change`, body: script }));
      return { status: "done", run: "7", exitCode: 0, output: "" };
    }
  };
  const doubles = turnDoubles({ approvals, computer: null, seat: SEAT, apps, files: { store, shell } });
  doubles.records = { ...doubles.records, directory: { ...doubles.records.directory, findBot: async () => ({ name: "Ada" }) } };
  return { turn: buildTools(doubles), made, calls, gate, store, answers, records };
}

/** What the bot is told of a change of many records waiting on the card, and why. */
const waitingBecause = (why) => ({
  status: "waiting_for_approval",
  note: `Nothing is changed: ${why}. The user has one card to approve or decline them all; tell them briefly what you'd do and that it's waiting for their OK.`
});
const PAST_FIVE = "more than 5 records of Deals in one reply";
/** The same, when the reply already changed records of the table, which stay changed. */
const waitingElse = (why) => ({
  status: "waiting_for_approval",
  note: `Nothing else is changed: ${why}. The user has one card to approve or decline them all; tell them briefly what you'd do and that it's waiting for their OK.`
});
const EARLIER_FIVE = "the 5 changed earlier in this reply stay changed";
const INTERNAL_FAILURE =
  "Something went wrong on Mercbot's side, so this didn't finish. Say so plainly, and read the records again before you try a change again.";

// A step's changes are decided on the reply's total at their write; what an earlier step already changed stays changed,
// and the bot and the card say so, never that nothing changed (bug 64; nothing is put back).
test("a sixth change of a shared table's records in a later step waits on a card listing it, and the five made stay changed", async (context) => {
  const { turn, made } = await dataTurn(context);
  for (const id of ids(1, 5)) assert.equal((await turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } })).status, "changed");
  await turn.tools.dataUpdate.execute({ table: "deals", id: "6", values: { amount: 1 } });
  await turn.tools.dataUpdate.execute({ table: "deals", id: "7", values: { amount: 2 } });
  assert.deepEqual(made.map(([kind, id]) => [kind, id]), ids(1, 5).map((id) => ["update", id]), "the sixth and seventh aren't made");
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I change 2 records of Deals: Deal 6 and Deal 7? 5 others of Deals were changed a moment ago and stay changed."
  ], "one card, which the seventh joined");
});

test("the sixth change in a later step is told nothing else is changed, why, and that the five made stay changed", async (context) => {
  const { turn } = await dataTurn(context);
  for (const id of ids(1, 5)) await turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } });
  assert.deepEqual(await turn.tools.dataUpdate.execute({ table: "deals", id: "6", values: { amount: 1 } }), waitingElse(`${PAST_FIVE}; ${EARLIER_FIVE}`));
  assert.deepEqual(await turn.tools.dataUpdate.execute({ table: "deals", id: "7", values: { amount: 2 } }),
    waitingElse(`${PAST_FIVE}; ${EARLIER_FIVE}; this change joins the same card`));
});

test("three changes of a shared table's records in one reply are made without asking", async (context) => {
  const { turn, made } = await dataTurn(context);
  for (const id of ["1", "2", "3"]) assert.equal((await turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } })).status, "changed");
  assert.deepEqual(made.map(([, id]) => id), ["1", "2", "3"]);
  assert.deepEqual(turn.after, []);
});

test("changes of a table each person has their own rows of are made without asking, however many", async (context) => {
  const { turn, made } = await dataTurn(context);
  for (const id of ["1", "2", "3", "4", "5", "6", "7"]) await turn.tools.dataUpdate.execute({ table: "notes", id, values: { title: "x" } });
  assert.equal(made.length, 7);
  assert.deepEqual(turn.after, []);
});

test("taking every open record off a shared list, some added by someone else, waits for the person's OK, however few", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 2, makers: { 2: { id: "9", name: "Priya" } } });
  assert.equal((await turn.tools.dataMarkObsolete.execute({ table: "deals", id: "1" })).status, "marked obsolete");
  assert.deepEqual(await turn.tools.dataMarkObsolete.execute({ table: "deals", id: "2" }),
    waitingElse("it would empty Deals, a list others added to; the 1 changed earlier in this reply stays changed"));
  assert.deepEqual(made.map(([kind, id]) => [kind, id]), [["away", "1"]]);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 1 thing off Deals, 1 added by Priya: Deal 2, leaving it empty? 1 other of Deals was changed a moment ago and stays changed."
  ]);
});

// Ticking off the last thing on a shared list, when the person added everything on it, is the list doing its job: only
// emptying it of what someone else added asks (the person's answer, 19 Dec).
test("taking the last records the person added off a shared list is made without asking", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 2 });
  for (const id of ["1", "2"]) assert.equal((await turn.tools.dataMarkObsolete.execute({ table: "deals", id })).status, "marked obsolete");
  assert.deepEqual(made.map(([kind, id]) => [kind, id]), [["away", "1"], ["away", "2"]]);
  assert.deepEqual(turn.after, []);
});

// A shared table's records are everyone's: a rule that allows, or Auto-review off, doesn't let many of them change
// without the card (the person's answer, 19 Dec).
test("a sixth change of a shared table's records waits for the person's OK even when their rules would allow it", async (context) => {
  const { turn, made } = await dataTurn(context, { rules: "allow" });
  for (const id of ["1", "2", "3", "4", "5"]) await turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } });
  assert.deepEqual(await turn.tools.dataUpdate.execute({ table: "deals", id: "6", values: { amount: 1 } }), waitingElse(`${PAST_FIVE}; ${EARLIER_FIVE}`));
  assert.equal(made.length, 5);
});

test("a change of 8 records of a shared table from a file waits for the person's OK on a card naming them", async (context) => {
  const csv = `id,title,amount\n${[1, 2, 3, 4, 5, 6, 7, 8].map((id) => `${id},Deal ${id},10`).join("\n")}\n`;
  const { turn, made } = await dataTurn(context, { csv });
  assert.deepEqual(await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" }), waitingBecause(PAST_FIVE));
  assert.deepEqual(made, [], "nothing is changed");
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I change 8 records of Deals: Deal 1, Deal 2, Deal 3, Deal 4, Deal 5 and 3 more?"
  ]);
});

test("a many-records card the person says yes to makes the changes it lists, as the bot that asked", async (context) => {
  const { turn, made, gate } = await dataTurn(context);
  for (const id of ["1", "2", "3", "4", "5", "6"]) await turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } });
  await turn.tools.dataMarkObsolete.execute({ table: "deals", id: "7" });
  const { action } = turn.after[0].body;
  const said = await ACTIONS[action.id].run({ apps: { gate }, call: {}, chatReaders: null }, action.args);
  assert.deepEqual(made.slice(5).map(([kind, id, table]) => [kind, id, table]), [["update", "6", "deals"], ["away", "7", "deals"]]);
  assert.deepEqual(said.body, { text: "Changed 2 records of Deals", detail: "Changed 2 records of Deals, as the card listed." });
});

test("a file's many-records card the person says yes to changes the file's records, unless the file changed since", async (context) => {
  const csv = `id,title,amount\n${[1, 2, 3, 4, 5, 6, 7, 8].map((id) => `${id},Deal ${id},10`).join("\n")}\n`;
  const { turn, made, gate, store } = await dataTurn(context, { csv });
  await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" });
  const { action } = turn.after[0].body;
  const card = { apps: { gate, registry: { loadTables: async () => [DEALS] } }, call: {}, chatReaders: null, files: { store }, place: {} };
  assert.equal((await ACTIONS[action.id].run(card, action.args)).body.text, "Changed 8 records of Deals");
  assert.deepEqual(made.map(([, id]) => id), ["1", "2", "3", "4", "5", "6", "7", "8"]);
  await writeFile((await store.existingFile({}, "/files/chat/deals.csv")).real, "id,title\n1,Other\n");
  assert.deepEqual((await ACTIONS[action.id].run(card, action.args)).body, {
    text: "Didn't change Deals",
    detail: "/files/chat/deals.csv changed or went after the card was made, so nothing was changed in Deals. Ask again."
  });
  assert.equal(made.length, 8, "nothing more is changed");
});

/** A CSV changing the amount of deals `ids`, with their titles. */
const dealsCsv = (ids) => `id,title,amount\n${ids.map((id) => `${id},Deal ${id},10`).join("\n")}\n`;
const ids = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => String(from + index));
// A shared list of 8 as bug 64 found it: 5 things added by one person, 2 by another, 1 by the person the bot works for.
const SHOPPING_MAKERS = Object.fromEntries([
  ...ids(1, 5).map((id) => [id, { id: "9", name: "Ana" }]),
  ...ids(6, 7).map((id) => [id, { id: "10", name: "Priya" }])
]);
const COMMAND_REFUSED = {
  status: 409,
  json: {
    error: "Nothing was changed: more than 5 records of Deals in one reply, or emptying it, wait for the person's OK on a " +
      "card, which a command can't show. Save the file in /files/chat and use data_change_many with it."
  }
};

test("a command's change of more than 5 records of a shared table is refused, so it can't go round the card", async (context) => {
  const { turn, made, answers } = await dataTurn(context);
  await turn.tools.runCommand.execute({ why: "Changing the deals' amounts", script: dealsCsv(ids(1, 6)), tables: true }, {});
  assert.deepEqual(answers, [COMMAND_REFUSED]);
  assert.deepEqual(made, [], "nothing is changed");
});

test("a command's change counts with the reply's other changes of the table, so 5 and then 1 more is refused", async (context) => {
  const { turn, made, answers } = await dataTurn(context);
  for (const id of ids(1, 5)) await turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } });
  await turn.tools.runCommand.execute({ why: "Changing a deal's amount", script: dealsCsv(["6"]), tables: true }, {});
  assert.deepEqual(answers, [{
    status: 409,
    json: { error: `${COMMAND_REFUSED.json.error.replace("Nothing was changed", "Nothing else was changed")} The 5 changed earlier in this reply stay changed.` }
  }]);
  assert.deepEqual(made.map(([, id]) => id), ids(1, 5), "the sixth isn't changed");
});

// Which of the two is counted first depends on which file read finishes first, so the test holds either order.
// A step's files are counted together, before either is written (bug 64): past the line neither is made. A card lists
// one file, so the other's bot is told to ask again once the person has answered.
test("two changes from files at once, 3 records each, count together: neither is made, and one card asks", async (context) => {
  const { turn, made } = await dataTurn(context, { csv: dealsCsv(ids(1, 3)) });
  const both = await Promise.all([1, 2].map(() => turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" })));
  assert.deepEqual(both.map((answer) => answer.status), ["waiting_for_approval", "waiting_for_approval"]);
  assert.deepEqual(made, [], "neither file's records are changed");
  assert.equal(turn.after.length, 1, "one card");
});

test("a many-records card says how many of the records someone else added, and who", async (context) => {
  const priya = { id: "9", name: "Priya" };
  const { turn } = await dataTurn(context, { csv: dealsCsv(ids(1, 8)), makers: { 2: priya, 5: priya, 7: priya, 8: { id: "10", name: "Sam" } } });
  await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" });
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I change 8 records of Deals, 3 added by Priya and 1 by Sam: Deal 1, Deal 2, Deal 3, Deal 4, Deal 5 and 3 more?"
  ]);
});

test("a single change's card says who added its record, and the records joining it add to that", async (context) => {
  const { turn } = await dataTurn(context, { makers: { 6: { id: "9", name: "Priya" }, 7: { id: "9", name: "Priya" } } });
  for (const id of ids(1, 8)) await turn.tools.dataMarkObsolete.execute({ table: "deals", id });
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 3 things off Deals, 2 added by Priya: Deal 6, Deal 7 and Deal 8? 5 others of Deals were changed a moment ago and stay changed."
  ]);
});

// Bug 64: a bot sent 8 put-aways at once, the first 5 went through, and the card asked only about the last 3, naming
// only one of the two people who added things. A step's calls all count before any reaches its write (the AI SDK runs
// them together once the model's answer has ended), so none is made.
test("8 put-aways at once on a shared list change nothing and wait on one card listing all 8", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 8, makers: SHOPPING_MAKERS });
  await Promise.all(ids(1, 8).map((id) => turn.tools.dataMarkObsolete.execute({ table: "deals", id })));
  assert.deepEqual(made, [], "nothing is changed");
  assert.deepEqual(turn.after.map((card) => card.body.action.args.changes.map((change) => change.id)), [ids(1, 8)]);
});

test("the card of 8 put-aways at once names both people who added them and says the list would be left empty", async (context) => {
  const { turn } = await dataTurn(context, { open: 8, makers: SHOPPING_MAKERS });
  await Promise.all(ids(1, 8).map((id) => turn.tools.dataMarkObsolete.execute({ table: "deals", id })));
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 8 things off Deals, 5 added by Ana and 2 by Priya: Deal 1, Deal 2, Deal 3, Deal 4, Deal 5 and 3 more, leaving it empty?"
  ]);
});

test("each of 8 put-aways at once is told nothing changed, why, and that it waits on the one card", async (context) => {
  const { turn } = await dataTurn(context, { open: 8, makers: SHOPPING_MAKERS });
  const told = await Promise.all(ids(1, 8).map((id) => turn.tools.dataMarkObsolete.execute({ table: "deals", id })));
  assert.deepEqual(told, [
    waitingBecause(PAST_FIVE),
    ...ids(2, 8).map(() => waitingBecause(`${PAST_FIVE}; this change joins the same card`))
  ]);
});

// A card's no is the person's "Don't do it" (botCards.js runs an action on "Go ahead" alone): nothing held was made.
test("8 put-aways at once leave every record of the list as it was until the person says yes", async (context) => {
  const { turn, records } = await dataTurn(context, { open: 8, makers: SHOPPING_MAKERS });
  await Promise.all(ids(1, 8).map((id) => turn.tools.dataMarkObsolete.execute({ table: "deals", id })));
  assert.deepEqual(records.map((record) => record.obsolete), Array(8).fill(false));
  assert.deepEqual(turn.after[0].body.options, ["Go ahead", "Don't do it"]);
});

test("the card of 8 put-aways at once makes all 8 once the person says yes", async (context) => {
  const { turn, gate, records } = await dataTurn(context, { open: 8, makers: SHOPPING_MAKERS });
  await Promise.all(ids(1, 8).map((id) => turn.tools.dataMarkObsolete.execute({ table: "deals", id })));
  const { action } = turn.after[0].body;
  const said = await ACTIONS[action.id].run({ apps: { gate }, call: {}, chatReaders: null }, action.args);
  assert.deepEqual(said.body, { text: "Changed 8 records of Deals", detail: "Changed 8 records of Deals, as the card listed." });
  assert.deepEqual(records.map((record) => record.obsolete), Array(8).fill(true));
});

// The bug's own calls were data_update: changes at once count each other as put-aways do.
test("8 changes at once of a shared table's records change nothing and wait on one card listing all 8", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 8 });
  await Promise.all(ids(1, 8).map((id) => turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } })));
  assert.deepEqual(made, [], "nothing is changed");
  assert.deepEqual(turn.after.map((card) => card.body.action.args.changes.map((change) => change.id)), [ids(1, 8)]);
});

// A step's calls count each other whichever is first to read its table, a file's rows too, which are known only once
// its file is read: the step's single changes wait for them.
test("a step's single changes and a file's changes of the same table, started together, change nothing past the line", async (context) => {
  const { turn, made } = await dataTurn(context, { csv: dealsCsv(ids(4, 6)) });
  await Promise.all([
    ...ids(1, 3).map((id) => turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } })),
    turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" })
  ]);
  assert.deepEqual(made, []);
});

// Each change of a step counts the moment its tool starts, before its table (or its file) is read, so the step's other
// changes, whose tables are read first, wait for it however late it's read on the database.
const LATE_CHANGES = Object.freeze({
  data_update: (tools) => tools.dataUpdate.execute({ table: "deals", id: "6", values: { amount: 1 } }),
  data_mark_obsolete: (tools) => tools.dataMarkObsolete.execute({ table: "deals", id: "6" }),
  data_attach_file: (tools) => tools.dataAttachFile.execute({ table: "deals", id: "6", field: "title", path: "/files/shared/deals.csv" }),
  data_change_many: (tools) => tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" })
});

test("a step's sixth change whose table is read last counts with the step's other five, so none of the six is made", async (context) => {
  for (const [id, sixth] of Object.entries(LATE_CHANGES)) {
    const { turn, gate, made } = await dataTurn(context, { csv: dealsCsv(["6"]) });
    const read = gate.tableFor;
    let reads = 0;
    gate.tableFor = async (...args) => {
      reads += 1;
      if (reads === 6) for (let wait = 0; wait < 5; wait += 1) await new Promise((resolve) => setImmediate(resolve));
      return read(...args);
    };
    await Promise.all([...ids(1, 5).map((each) => turn.tools.dataUpdate.execute({ table: "deals", id: each, values: { amount: 1 } })), sixth(turn.tools)]);
    assert.deepEqual(made, [], `${id} read last`);
  }
});

// Emptying a list of others' things holds the step's every change of that list, not only its put-aways.
test("a change in a step whose put-aways would empty a list of others' things isn't made either", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 2, makers: { 2: { id: "9", name: "Priya" } } });
  await Promise.all([
    turn.tools.dataUpdate.execute({ table: "deals", id: "1", values: { amount: 1 } }),
    ...ids(1, 2).map((id) => turn.tools.dataMarkObsolete.execute({ table: "deals", id }))
  ]);
  assert.deepEqual(made, []);
});

// The card of a step's changes reads their titles, whose they are and whether the list is left empty once for them all.
test("8 put-aways at once read the gate, past each call's own table, as often as 30 do", async (context) => {
  const asked = async (count) => {
    const { turn, calls } = await dataTurn(context, { open: count, makers: SHOPPING_MAKERS });
    await Promise.all(ids(1, count).map((id) => turn.tools.dataMarkObsolete.execute({ table: "deals", id })));
    assert.equal(turn.after.length, 1, "it asks");
    return calls.filter((name) => name !== "tableFor").sort();
  };
  assert.deepEqual(await asked(30), await asked(8));
});

// Bug 64, the person's answer: Shopping takes a thing off its list by ticking "removed" (the catalog's list.takeOff), so
// ticking it is taking the thing off, as putting it away is; ticking "done" (list.finished, bought) is an ordinary change.
const takeOff = (tools, id) => tools.dataUpdate.execute({ table: "shopping_wants", id, values: { removed: true } });
const finish = (tools, id) => tools.dataUpdate.execute({ table: "shopping_wants", id, values: { done: true } });
const PRIYAS = (count) => Object.fromEntries(ids(1, count).map((id) => [id, { id: "10", name: "Priya" }]));

test("8 things ticked off a shared shopping list at once change nothing and ask on one card to take them off, leaving it empty", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 8, makers: SHOPPING_MAKERS, named: "Thing" });
  await Promise.all(ids(1, 8).map((id) => takeOff(turn.tools, id)));
  assert.deepEqual(made, [], "nothing is changed");
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 8 things off Shopping list, 5 added by Ana and 2 by Priya: Thing 1, Thing 2, Thing 3, Thing 4, Thing 5 and 3 more, leaving it empty?"
  ]);
});

test("ticking off all 3 things another person put on a shared shopping list changes nothing and asks, leaving it empty", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 3, makers: PRIYAS(3), named: "Thing" });
  const told = await Promise.all(ids(1, 3).map((id) => takeOff(turn.tools, id)));
  assert.deepEqual(made, []);
  assert.deepEqual(told[0], waitingBecause("it would empty Shopping list, a list others added to"));
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 3 things off Shopping list, 3 added by Priya: Thing 1, Thing 2 and Thing 3, leaving it empty?"
  ]);
});

test("marking 3 things another person put on a shared shopping list bought changes them without asking", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 3, makers: PRIYAS(3), named: "Thing" });
  await Promise.all(ids(1, 3).map((id) => finish(turn.tools, id)));
  assert.deepEqual(made.map(([kind, id, , values]) => [kind, id, values]), ids(1, 3).map((id) => ["update", id, { done: true }]));
  assert.deepEqual(turn.after, []);
});

test("marking 6 things of a shared shopping list bought in one reply asks on the more-than-5 card", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 6, named: "Thing" });
  await Promise.all(ids(1, 6).map((id) => finish(turn.tools, id)));
  assert.deepEqual(made, []);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I change 6 records of Shopping list: Thing 1, Thing 2, Thing 3, Thing 4, Thing 5 and 1 more?"
  ]);
});

test("unticking a thing's take-off field takes nothing off", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 1, makers: PRIYAS(1), named: "Thing" });
  await turn.tools.dataUpdate.execute({ table: "shopping_wants", id: "1", values: { removed: false } });
  assert.deepEqual(made.map(([kind, id]) => [kind, id]), [["update", "1"]]);
  assert.deepEqual(turn.after, []);
});

test("ticking a yes/no field of a table that declares no take-off field takes nothing off", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 3, makers: PRIYAS(3), named: "Thing" });
  await Promise.all(ids(1, 3).map((id) => turn.tools.dataUpdate.execute({ table: "chores", id, values: { removed: true } })));
  assert.deepEqual(made.map(([kind, id]) => [kind, id]), ids(1, 3).map((id) => ["update", id]));
  assert.deepEqual(turn.after, []);
});

test("a file's rows ticking off every thing on a shared shopping list change nothing and ask, leaving it empty", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 2, makers: PRIYAS(2), named: "Thing", csv: "id,removed\n1,yes\n2,yes\n" });
  await turn.tools.dataChangeMany.execute({ table: "shopping_wants", path: "/files/chat/deals.csv" });
  assert.deepEqual(made, []);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 2 things off Shopping list, 2 added by Priya: Thing 1 and Thing 2, leaving it empty?"
  ]);
});

test("a command's change ticking off every thing another person put on a shared shopping list is refused, so it can't go round the card", async (context) => {
  const { turn, made, answers } = await dataTurn(context, { open: 3, makers: PRIYAS(3), named: "Thing", commanded: "shopping_wants" });
  await turn.tools.runCommand.execute({ why: "Clearing the shopping list", script: "id,removed\n1,yes\n2,Yes\n3,1\n", tables: true }, {});
  assert.deepEqual(answers, [{ status: 409, json: { error: COMMAND_REFUSED.json.error.replace("Deals", "Shopping list") } }]);
  assert.deepEqual(made, [], "nothing is changed");
});

// Shopping's list is what's still to buy: a thing bought ("done") is off it as one taken off is (the app's own list,
// done != true && removed != true), so the things bought before don't hide that a step empties it.
test("ticking off every thing still to buy on a shared shopping list asks, leaving it empty, whatever was bought before", async (context) => {
  const { turn, made, records } = await dataTurn(context, { open: 5, makers: PRIYAS(3), named: "Thing" });
  for (const record of records.slice(3)) record.f_done = true;
  await Promise.all(ids(1, 3).map((id) => takeOff(turn.tools, id)));
  assert.deepEqual(made, []);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 3 things off Shopping list, 3 added by Priya: Thing 1, Thing 2 and Thing 3, leaving it empty?"
  ]);
});

// Only emptying the list of things others added asks: ticking again a thing someone else took off already empties
// nobody's list.
test("ticking off the person's own last things and again one another person took off already is made without asking", async (context) => {
  const { turn, made, records } = await dataTurn(context, { open: 3, makers: { 3: { id: "10", name: "Priya" } }, named: "Thing" });
  records[2].f_removed = true;
  await Promise.all(ids(1, 3).map((id) => takeOff(turn.tools, id)));
  assert.deepEqual(made.map(([kind, id]) => [kind, id]), ids(1, 3).map((id) => ["update", id]));
  assert.deepEqual(turn.after, []);
});

test("ticking things off and bought at once on every thing another person put on a shared shopping list asks to take them off", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 3, makers: PRIYAS(3), named: "Thing" });
  await Promise.all(ids(1, 3).map((id) => turn.tools.dataUpdate.execute({ table: "shopping_wants", id, values: { removed: true, done: true } })));
  assert.deepEqual(made, []);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 3 things off Shopping list, 3 added by Priya: Thing 1, Thing 2 and Thing 3, leaving it empty?"
  ]);
});

// Whether a step would leave the list empty is read for the table in the same two reads, filtered in the query, however
// many it ticks: what's left open beside them, then which of them are open.
test("a step ticking things off a shared shopping list reads whether it's left empty in two reads, for 2 things as for 5", async (context) => {
  const reads = async (count) => {
    const { turn, calls } = await dataTurn(context, { open: count, makers: PRIYAS(count), named: "Thing" });
    await Promise.all(ids(1, count).map((id) => takeOff(turn.tools, id)));
    assert.equal(turn.after.length, 1, "it asks");
    return calls.filter((name) => name === "read").length;
  };
  assert.deepEqual([await reads(2), await reads(5)], [2, 2]);
});

// A list emptied of more than a page of things at once is still emptied: decided in the query, never on one page.
test("a file's rows ticking off all 55 things another person put on a shared shopping list ask, leaving it empty", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 55, makers: PRIYAS(55), named: "Thing", csv: `id,removed\n${ids(1, 55).map((id) => `${id},yes`).join("\n")}\n` });
  await turn.tools.dataChangeMany.execute({ table: "shopping_wants", path: "/files/chat/deals.csv" });
  assert.deepEqual(made, []);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 55 things off Shopping list, 55 added by Priya: Thing 1, Thing 2, Thing 3, Thing 4, Thing 5 and 50 more, leaving it empty?"
  ]);
});

// More things than one `id in` takes (100) are asked about in parts of the same two reads, never refused by the gate.
test("a file's rows ticking off all 120 things another person put on a shared shopping list ask, leaving it empty", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 120, makers: PRIYAS(120), named: "Thing", csv: `id,removed\n${ids(1, 120).map((id) => `${id},yes`).join("\n")}\n` });
  await turn.tools.dataChangeMany.execute({ table: "shopping_wants", path: "/files/chat/deals.csv" });
  assert.deepEqual(made, []);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 120 things off Shopping list, 120 added by Priya: Thing 1, Thing 2, Thing 3, Thing 4, Thing 5 and 115 more, leaving it empty?"
  ]);
});

// More than a formula's parse takes (a few hundred ids) are asked about all the same.
test("a file's rows ticking off all 600 things another person put on a shared shopping list ask, leaving it empty", async (context) => {
  const { turn, made } = await dataTurn(context, { open: 600, makers: PRIYAS(600), named: "Thing", csv: `id,removed\n${ids(1, 600).map((id) => `${id},yes`).join("\n")}\n` });
  await turn.tools.dataChangeMany.execute({ table: "shopping_wants", path: "/files/chat/deals.csv" });
  assert.deepEqual(made, []);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I take 600 things off Shopping list, 600 added by Priya: Thing 1, Thing 2, Thing 3, Thing 4, Thing 5 and 595 more, leaving it empty?"
  ]);
});

// A fault while the card is asked (the database gone) is the server's failure: every change waiting on that card is told
// so, never left waiting for an answer that can't come.
test("a fault while asking the card answers every change waiting on it with the server's failure", async (context) => {
  context.mock.method(console, "error", () => {});
  const { turn, gate } = await dataTurn(context);
  gate.makers = async () => {
    throw Object.assign(new Error("Connection terminated unexpectedly"), { severity: "FATAL", routine: "ProcessInterrupts" });
  };
  const told = await Promise.all(ids(1, 7).map((id) => turn.tools.dataMarkObsolete.execute({ table: "deals", id })));
  assert.deepEqual(told, ids(1, 7).map(() => ({ error: INTERNAL_FAILURE })));
});

// A file's or a command's change made within the count in an earlier step stays changed: the bot and the card say so,
// never that nothing is.
test("a sixth change after a file changed 5 is told the file's 5 stay changed", async (context) => {
  const { turn } = await dataTurn(context, { csv: dealsCsv(ids(1, 5)) });
  await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" });
  assert.deepEqual(await turn.tools.dataUpdate.execute({ table: "deals", id: "6", values: { amount: 1 } }),
    waitingElse(`${PAST_FIVE}; ${EARLIER_FIVE}`));
});

test("the card of a sixth change after a file changed 5 asks about the sixth alone and says the file's 5 stay changed", async (context) => {
  const { turn } = await dataTurn(context, { csv: dealsCsv(ids(1, 5)) });
  await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" });
  await turn.tools.dataUpdate.execute({ table: "deals", id: "6", values: { amount: 1 } });
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I change 1 record of Deals: Deal 6? 5 others of Deals were changed a moment ago and stay changed."
  ]);
});

test("a command's refusal after a file changed 3 records of the table says the file's 3 stay changed", async (context) => {
  const { turn, answers } = await dataTurn(context, { csv: dealsCsv(ids(1, 3)) });
  await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" });
  await turn.tools.runCommand.execute({ why: "Changing deals' amounts", script: dealsCsv(ids(4, 6)), tables: true }, {});
  assert.deepEqual(answers, [{
    status: 409,
    json: { error: `${COMMAND_REFUSED.json.error.replace("Nothing was changed", "Nothing else was changed")} The 3 changed earlier in this reply stay changed.` }
  }]);
});

// One gateway (D-311): every write of a home's records a bot's tool makes is asked of the reply's counter first, which
// decides how it counts. The record-writing tools, each with an input that writes once; a command's mercbot-data change
// is written through the same counter (botTools.js gives bulkData `many.fromCommand`).
const RECORD_TOOLS = Object.freeze({
  data_create: { table: "deals", values: { title: "Deal 9" } },
  data_update: { table: "deals", id: "1", values: { amount: 1 } },
  data_mark_obsolete: { table: "deals", id: "1" },
  data_attach_file: { table: "deals", id: "1", field: "title", path: "/files/shared/deals.csv" },
  data_import: { table: "deals", path: "/files/shared/new-deals.csv" },
  data_change_many: { table: "deals", path: "/files/shared/deals.csv" }
});
// The other tools that change something write no record of a home's tables (they change its tables and fields, apps,
// scripts, views, watches and linked calendars, or a draft's practice data), or are outside the count by D-311: an
// app's own functions (app_call, D-164) and the Builder moving an app's records by hand on an owner's yes
// (app_data_upgrade, template_update's upgrades, template_install's sample records, D-169).
const NO_RECORD_TOOLS = Object.freeze([
  "table_ensure", "table_extend", "table_field_add", "calendars_link", "watch_create", "watch_pause", "watch_resume",
  "watch_remove", "app_create", "app_set_icon", "app_save_draft", "app_try", "app_test_save", "view_save",
  "template_install", "template_update", "app_data_upgrade", "table_create", "table_checks", "table_no_overlap", "field_add",
  "field_rename",
  "field_formula", "field_checks", "field_remove", "script_write", "script_save", "script_remove", "script_rename", "app_call"
]);

/**
 * A reply's record-writing tools over a stand-in gate whose every write notes the tool writing in `wrote`, and, in
 * `uncounted`, each write the reply's counter didn't make: the real counter, watched for making the write it decided
 * (`one`'s, a file's `fromFile`, a command's `fromCommand`) for the tool driven now, or for being asked about a record
 * added (`ask`), which counts nothing.
 */
async function guardedTools(context, { wrote, uncounted }) {
  let driving = null;
  const counted = new Set();
  const records = ids(1, 3).map((id) => ({ id, obsolete: false, f_title: `Deal ${id}`, f_amount: null }));
  const writing = (name, answer) => async (...args) => {
    wrote.add(driving);
    if (!counted.has(driving)) uncounted.push(`${driving} wrote with gate.${name} without the reply's counter deciding it`);
    return answer(...args);
  };
  const filed = (name, answer) => async (ctx, table, rows, options) => (options.dryRun ? answer(rows, true) : writing(name, () => answer(rows, false))());
  const gate = {
    tableFor: async () => ({ table: DEALS }),
    tableAs: async () => ({ table: DEALS }),
    canReach: async () => true,
    get: async (_ctx, _table, id) => ({ ...records.find((record) => record.id === String(id)) }),
    read: async () => ({ records, total: records.length }),
    makers: async () => new Map(),
    create: writing("create", () => ({ id: "9", f_title: "Deal 9" })),
    createMany: writing("createMany", () => []),
    update: writing("update", (_ctx, _table, id) => ({ id: String(id) })),
    updateMany: writing("updateMany", () => []),
    markObsolete: writing("markObsolete", () => null),
    markObsoleteMany: writing("markObsoleteMany", () => null),
    restore: writing("restore", () => null),
    attachFile: writing("attachFile", (_ctx, _table, id) => ({ id: String(id) })),
    importRecords: filed("importRecords", (rows, dryRun) => ({ imported: dryRun ? 0 : rows.length, errors: [] })),
    changeRecords: filed("changeRecords", (rows, dryRun) => ({ changed: dryRun ? 0 : rows.length, obsolete: 0, errors: [] }))
  };
  const folder = await mkdtemp(path.join(os.tmpdir(), "mercbot-one-gateway-"));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const files = { "/files/shared/deals.csv": dealsCsv(["1"]), "/files/shared/new-deals.csv": "title,amount\nDeal 9,10\n" };
  for (const [wanted, text] of Object.entries(files)) await writeFile(path.join(folder, path.basename(wanted)), text);
  const fileAt = async (wanted) => {
    const real = path.join(folder, path.basename(wanted));
    return { real, folder: "shared", stat: await stat(real) };
  };
  const apps = { gate, watches: {}, registry: { loadTables: async () => [DEALS] } };
  const actor = async () => ({ type: "bot", id: "3", name: "Ada" });
  const ctx = async () => ({ options: {}, actor: await actor(), via: { kind: "chat", botId: "3" } });
  const after = [];
  const counter = manyRecords({ gate, ctx, actor, after, waitsForOk: async () => null, userId: "7" });
  /** `write`, noted as the counter's for the tool driven now. */
  const decided = (write) => (...args) => {
    counted.add(driving);
    return write(...args);
  };
  const many = {
    ask: (change) => {
      if (change.added) counted.add(driving);
      return counter.ask(change);
    },
    one: (table, entry, make) => counter.one(table, entry, decided(make)),
    fromFile: (table, file) => counter.fromFile(table, { ...file, write: decided(file.write) }),
    fromCommand: (table, change, write) => counter.fromCommand(table, change, decided(write))
  };
  const tools = buildAppTools({
    apps, directory: { findBot: async () => ({ name: "Ada" }) }, call: {}, botId: "3", chatBotId: null, userId: "7",
    isBuilder: false, after, attempted: [], via: { kind: "chat", botId: "3" }, fileAt, privateChat: false, many,
    waitsForOk: async () => null
  });
  const commands = createBulkData({ apps, ctx, call: {}, writes: many.fromCommand });
  /** Drives `id` once with `run`. */
  async function drive(id, run) {
    driving = id;
    const answer = await run();
    assert.equal(answer?.error, undefined, `${id} answered ${answer?.error}`);
  }
  return { tools, commands, drive };
}

test("every tool that changes something either writes records through the counter's guard or is named as writing none", () => {
  assert.deepEqual([...Object.keys(RECORD_TOOLS), ...NO_RECORD_TOOLS].sort(), [...APP_ACTIONS].sort());
});

test("every record-writing tool, and a command's mercbot-data change, is counted by the reply's counter before it writes", async (context) => {
  const seen = { wrote: new Set(), uncounted: [] };
  // Each in a reply of its own, so the line is never passed.
  for (const [id, input] of Object.entries(RECORD_TOOLS)) {
    const { tools, drive } = await guardedTools(context, seen);
    await drive(id, () => Object.values(tools).find((tool) => tool.id === id).execute(input, {}));
  }
  const { commands, drive } = await guardedTools(context, seen);
  await drive("mercbot-data change", () => commands.changeCsv({ table: "deals", csv: dealsCsv(["2"]) }));
  const { wrote, uncounted } = seen;
  assert.deepEqual(uncounted, []);
  assert.deepEqual([...wrote].sort(), [...Object.keys(RECORD_TOOLS), "mercbot-data change"].sort(), "each wrote once, so the guard saw it");
});

// Once a single change's card holds a table's changes, a file of that table isn't made, nor put on the card, whose
// changes it would mix with: the bot asks again once the person has answered.
test("a file's change after a single change's card of its table isn't made, and the bot is told to ask again", async (context) => {
  const { turn, made } = await dataTurn(context, { csv: dealsCsv(ids(7, 8)) });
  for (const id of ids(1, 6)) await turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } });
  assert.deepEqual(await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" }), waitingElse(
    `${PAST_FIVE}; ${EARLIER_FIVE}; this file isn't on its card: ask again for it once the person has answered`
  ));
  assert.deepEqual(made.map(([kind, id]) => [kind, id]), ids(1, 5).map((id) => ["update", id]));
  assert.equal(turn.after.length, 1, "one card, the single change's");
});

test("a single change after a file's card of its table isn't made, and the bot is told to ask again", async (context) => {
  const { turn, made } = await dataTurn(context, { csv: dealsCsv(ids(1, 6)) });
  await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" });
  assert.deepEqual(await turn.tools.dataUpdate.execute({ table: "deals", id: "7", values: { amount: 1 } }),
    waitingBecause(`${PAST_FIVE}; this change isn't on its card: ask again for it once the person has answered`));
  assert.deepEqual(made, []);
  assert.equal(turn.after.length, 1, "one card, the file's");
});

// A file put on a record changes it, and a card can't attach one: past the line it isn't attached, and the bot says so.
test("a file attached past the line of a shared table is refused, saying why and that a card can't attach it", async (context) => {
  const { turn, made } = await dataTurn(context);
  for (const id of ids(1, 5)) await turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } });
  assert.deepEqual(await turn.tools.dataAttachFile.execute({ table: "deals", id: "6", field: "title", path: "/files/shared/deals.csv" }), {
    error: `Nothing else is changed: ${PAST_FIVE}; ${EARLIER_FIVE}. A card can't attach a file, so this one isn't attached: ` +
      "tell the person, and attach it in a later reply."
  });
  assert.equal(made.length, 5);
});

test("records added one at a time count nothing towards the line", async (context) => {
  const { turn, made } = await dataTurn(context);
  for (const title of ["A", "B", "C", "D", "E", "F", "G"]) await turn.tools.dataCreate.execute({ table: "deals", values: { title } });
  assert.equal(made.length, 7);
  assert.deepEqual(turn.after, []);
});

test("asking about a file's records reads the gate as often for 50 records as for 6", async (context) => {
  const asked = async (count) => {
    const { turn, calls } = await dataTurn(context, { open: 60, csv: dealsCsv(ids(1, count)) });
    await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" });
    assert.equal(turn.after.length, 1, "it asks");
    return calls;
  };
  assert.deepEqual(await asked(50), await asked(6));
});

// A bot reading a shared table's records sees who added each (bug 64): "you" for the person it works for (person 7),
// else that person's name, from one read of the makers however many records the page holds. A table each person has
// their own rows of (D-145) says nobody's, and isn't asked whose.
test("a query of a shared table says who added each record, you for the person the bot works for", async (context) => {
  const { turn } = await dataTurn(context, { open: 3, makers: { 2: { id: "9", name: "Priya" } } });
  assert.deepEqual(await turn.tools.dataQuery.execute({ table: "deals" }), {
    table: "deals",
    total: 3,
    records: dataOnly([
      { id: "1", title: "Deal 1", amount: null, added_by: "you" },
      { id: "2", title: "Deal 2", amount: null, added_by: "Priya" },
      { id: "3", title: "Deal 3", amount: null, added_by: "you" }
    ])
  });
});

test("a query of a shared table reads who added its records once for the whole page", async (context) => {
  const { turn, calls } = await dataTurn(context, { open: 20 });
  await turn.tools.dataQuery.execute({ table: "deals" });
  assert.equal(calls.filter((name) => name === "makers").length, 1);
});

test("a query of a table each person has their own rows of says nobody's, and doesn't ask whose", async (context) => {
  const { turn, calls } = await dataTurn(context, { open: 2 });
  assert.deepEqual(await turn.tools.dataQuery.execute({ table: "notes" }), {
    table: "notes",
    total: 2,
    records: dataOnly([{ id: "1", title: "Deal 1", whose: null }, { id: "2", title: "Deal 2", whose: null }])
  });
  assert.equal(calls.includes("makers"), false);
});

// Changing several records one call at a time splits the line the person's OK is asked past (bug 64): the tools that
// change one record say to change several in one data_change_many call, and when that asks first.
const SEVERAL = "To change or put away several records, use one data_change_many call: more than 5 records of a shared table, " +
  "or emptying a list others added to, asks the person first.";

test("data_update says to change several records in one data_change_many call, and when that asks first", () => {
  const tools = buildAppTools({ apps: { gate: {}, watches: {} }, directory: {}, call: {}, botId: "1", via: { kind: "chat", botId: "1" }, after: [], attempted: [] });
  assert.equal(tools.dataUpdate.description,
    `Change fields of one record. Only the fields given change. A file or picture field is set with data_attach_file. ${SEVERAL}`);
});

test("data_mark_obsolete says to put away several records in one data_change_many call, and when that asks first", () => {
  const tools = buildAppTools({ apps: { gate: {}, watches: {} }, directory: {}, call: {}, botId: "1", via: { kind: "chat", botId: "1" }, after: [], attempted: [] });
  assert.equal(tools.dataMarkObsolete.description,
    `Mark a record obsolete: it's hidden but kept, and can be restored. Records are never deleted. ${SEVERAL}`);
});
