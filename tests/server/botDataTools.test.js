import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { ACTIONS } from "../../packages/bots/src/server/botActions.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { wherePlan } from "../../packages/bots/src/server/bulkData.js";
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
const OWN_NOTES = Object.freeze({
  id: "t_notes", key: "notes", label: "Notes", titleFieldId: "f_title",
  fields: [{ id: "f_title", key: "title", type: "text" }, { id: "f_whose", key: "whose", type: "person", options: { owner: true } }]
});

/**
 * Bot 3's turn over a data gate holding `open` records of deals (ids "1"…, titled "Deal 1"…) and of notes, keeping each
 * change made in `made` and the name of each gate call in `calls`; `makers` says who added which deal (by id, person 7
 * the rest); a CSV file at /files/chat/deals.csv holds `csv`, in a folder of the test's own. Its command line is a
 * stand-in whose every command posts its script, a CSV, to mercbot-data's change of deals, keeping the answer in
 * `answers`.
 */
async function dataTurn(context, { open = 20, csv = "", makers = {}, rules = null } = {}) {
  const made = [];
  const calls = [];
  const tables = { deals: DEALS, notes: OWN_NOTES };
  const records = Array.from({ length: open }, (_, index) => ({ id: String(index + 1), f_title: `Deal ${index + 1}` }));
  const gate = {
    tableFor: async (name) => ({ table: tables[name] }),
    tableAs: async (_ctx, name) => ({ table: tables[name] }),
    canReach: async () => true,
    get: async (_ctx, _table, id) => records.find((record) => record.id === String(id)),
    read: async (_ctx, _table, { page }) => {
      const left = records.filter((record) => !made.some((change) => change[0] === "away" && change[1] === record.id));
      return { records: left.slice(0, page.size), total: left.length };
    },
    update: async (_ctx, table, id, values) => (made.push(["update", id, table]), { id, ...values }),
    markObsolete: async (_ctx, table, id) => made.push(["away", id, table]),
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
  const store = { existingFile: async (_place, wanted) => (wanted === "/files/chat/deals.csv" ? { real, folder: "chat", stat: await stat(real) } : null) };
  const approvals = { decide: async (_action, { reversible }) => rules || (reversible ? "allow" : "ask") };
  const apps = { gate, registry: { loadTables: async () => Object.values(tables) } };
  const answers = [];
  const shell = {
    available: () => true,
    start: async ({ script, data }) => {
      answers.push(await data.handle({ method: "POST", path: "/tables/deals/change", body: script }));
      return { status: "done", run: "7", exitCode: 0, output: "" };
    }
  };
  const doubles = turnDoubles({ approvals, computer: null, seat: SEAT, apps, files: { store, shell } });
  doubles.records = { ...doubles.records, directory: { ...doubles.records.directory, findBot: async () => ({ name: "Ada" }) } };
  return { turn: buildTools(doubles), made, calls, gate, store, answers };
}

const WAITING = {
  status: "waiting_for_approval",
  note: "Nothing has been done yet. The user has a card to approve or decline it; tell them briefly what you'd do and that it's waiting for their OK."
};

test("a sixth change of a shared table's records in one reply waits for the person's OK on a card listing it", async (context) => {
  const { turn, made } = await dataTurn(context);
  for (const id of ["1", "2", "3", "4", "5"]) assert.equal((await turn.tools.dataUpdate.execute({ table: "deals", id, values: { amount: 1 } })).status, "changed");
  assert.deepEqual(await turn.tools.dataUpdate.execute({ table: "deals", id: "6", values: { amount: 1 } }), WAITING);
  assert.deepEqual(await turn.tools.dataUpdate.execute({ table: "deals", id: "7", values: { amount: 2 } }), WAITING);
  assert.deepEqual(made.map(([, id]) => id), ["1", "2", "3", "4", "5"], "the sixth and seventh aren't made");
  assert.deepEqual(turn.after.map((card) => card.body.question), ["Shall I change 2 records of Deals: Deal 6 and Deal 7?"], "one card, which the seventh joined");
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
  const { turn, made } = await dataTurn(context, { open: 2, makers: { 2: { id: "9", name: "Julian" } } });
  assert.equal((await turn.tools.dataMarkObsolete.execute({ table: "deals", id: "1" })).status, "marked obsolete");
  assert.deepEqual(await turn.tools.dataMarkObsolete.execute({ table: "deals", id: "2" }), WAITING);
  assert.deepEqual(made.map(([kind, id]) => [kind, id]), [["away", "1"]]);
  assert.deepEqual(turn.after.map((card) => card.body.question), ["Shall I take 1 record off Deals, 1 added by Julian: Deal 2, leaving Deals empty?"]);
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
  assert.deepEqual(await turn.tools.dataUpdate.execute({ table: "deals", id: "6", values: { amount: 1 } }), WAITING);
  assert.equal(made.length, 5);
});

test("a change of 8 records of a shared table from a file waits for the person's OK on a card naming them", async (context) => {
  const csv = `id,title,amount\n${[1, 2, 3, 4, 5, 6, 7, 8].map((id) => `${id},Deal ${id},10`).join("\n")}\n`;
  const { turn, made } = await dataTurn(context, { csv });
  assert.deepEqual(await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" }), WAITING);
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
  assert.deepEqual(answers, [COMMAND_REFUSED]);
  assert.deepEqual(made.map(([, id]) => id), ids(1, 5), "the sixth isn't changed");
});

// Which of the two is counted first depends on which file read finishes first, so the test holds either order.
test("two changes from files at once, 3 records each, count together: one of them waits for the person's OK", async (context) => {
  const { turn, made } = await dataTurn(context, { csv: dealsCsv(ids(1, 3)) });
  const both = await Promise.all([1, 2].map(() => turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" })));
  assert.deepEqual(both.map((answer) => String(answer.status ?? answer.changed)).sort(), ["3", "waiting_for_approval"]);
  assert.equal(made.length, 3, "only one file's records are changed");
});

test("a many-records card says how many of the records someone else added, and who", async (context) => {
  const julian = { id: "9", name: "Julian" };
  const { turn } = await dataTurn(context, { csv: dealsCsv(ids(1, 8)), makers: { 2: julian, 5: julian, 7: julian, 8: { id: "10", name: "Sam" } } });
  await turn.tools.dataChangeMany.execute({ table: "deals", path: "/files/chat/deals.csv" });
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I change 8 records of Deals, 3 added by Julian and 1 by Sam: Deal 1, Deal 2, Deal 3, Deal 4, Deal 5 and 3 more?"
  ]);
});

test("a single change's card says who added its record, and the records joining it add to that", async (context) => {
  const { turn } = await dataTurn(context, { makers: { 6: { id: "9", name: "Julian" }, 7: { id: "9", name: "Julian" } } });
  for (const id of ids(1, 8)) await turn.tools.dataMarkObsolete.execute({ table: "deals", id });
  assert.deepEqual(turn.after.map((card) => card.body.question), ["Shall I take 3 records off Deals, 2 added by Julian: Deal 6, Deal 7 and Deal 8?"]);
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
