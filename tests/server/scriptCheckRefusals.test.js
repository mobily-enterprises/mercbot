import assert from "node:assert/strict";
import test from "node:test";
import { checkQuery, createScriptChecks, totalsPaging, whereFor } from "../../packages/apps/src/server/scriptChecks.js";

// A script's settings and reads refused in the words its Builder reads (D-164, D-166): a totals call's `all`, a tool's
// settings, a grouped query's field, and a where matching a record's id.
const { checkScript } = createScriptChecks({ pool: null, ready: null });
const DEALS = {
  id: "t1",
  key: "deals",
  label: "Deals",
  obsolete: false,
  fields: [
    { id: "f1", key: "name", label: "Name", type: "text", options: {}, obsolete: false },
    { id: "f2", key: "closed_on", label: "Closed on", type: "date", options: {}, obsolete: false },
    { id: "f3", key: "stage", label: "Stage", type: "choice", options: { choices: ["Open", "Won"] }, obsolete: false }
  ]
};
const message = (work) => {
  try {
    work();
  } catch (error) {
    return error.message;
  }
  return "nothing";
};

test("records.totals' all is true or false: any other value is refused", () => {
  assert.equal(message(() => totalsPaging({ all: "yes" })), "records.totals: all is true, for every group.");
  assert.deepEqual(totalsPaging({ all: false }), { all: false, page: null });
});

test("a tool's setting other than description, input and writes is refused, naming it", () => {
  const input = { key: "to_buy", kind: "source", summary: "What to buy", code: "async function main() { return [] }", tests: [{}], settings: { tool: { description: "What to buy at a shop", input: {}, colour: "red" } } };
  assert.deepEqual(checkScript(input, []).errors.map(({ path, message: words }) => `${path}: ${words}`), [
    'settings.tool.colour: "colour" isn\'t a setting of a tool: it has description, input and writes.'
  ]);
});

test("records.query grouping by a field the table hasn't got is refused, naming the table and the field", () => {
  assert.equal(message(() => checkQuery(DEALS, { from: "deals", groupBy: "owner", every: { date: "closed_on" } })), 'records.query: Deals has no field "owner" to group by.');
});

test("a script's where comparing a record's id other than by ==, != or in is refused, saying how", () => {
  assert.equal(message(() => whereFor(DEALS, "=id > params.id", { id: "5" })), 'where: a record\'s id is matched with ==, != or in, like "=id in params.ids" or "=id == params.id".');
});

test("a script's where may match a record's id with ==, != or in", () => {
  for (const where of ["=id == params.id", "=id != params.id", "=id in params.ids"]) {
    assert.deepEqual(whereFor(DEALS, where, { id: "5", ids: ["5", "6"] }).values, { params: { id: "5", ids: ["5", "6"] } }, where);
  }
});
