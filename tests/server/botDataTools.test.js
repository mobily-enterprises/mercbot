import assert from "node:assert/strict";
import test from "node:test";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { wherePlan } from "../../packages/bots/src/server/bulkData.js";

// A bot reads a table's records with data_query (D-35, D-183): one page, so its description says how many it answers,
// that its answer has the whole count, and what to do when that is more; its filters match records by id as scripts'
// do (D-166).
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
