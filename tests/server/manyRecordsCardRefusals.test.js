import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ACTIONS, csvPrint } from "../../packages/bots/src/server/botActions.js";

// A many-records card the person said yes to (D-311) makes its changes: one by one, where the data gate's refusal of
// one record leaves that record out and says why on the card's line, and any other failure stops it; or a CSV file's,
// all or none, where a refused row changes nothing. The data gate is a stand-in keeping each change it made, which
// refuses as the real one does (a 4xx with its sentence).

const DEALS = { id: "t_deals", key: "deals", label: "Deals", fields: [{ id: "f_title", key: "title", type: "text" }, { id: "f_amount", key: "amount", type: "money" }] };
const BOT = { type: "bot", id: "3", name: "Ada" };

/** A data gate over Deals keeping each change in `made`; `refuse(id)` answers the error its update of `id` throws. */
function dealsGate(refuse = () => null) {
  const made = [];
  const gate = {
    tableAs: async () => ({ table: DEALS }),
    canReach: async () => true,
    update: async (_ctx, table, id, values) => {
      const error = refuse(id);
      if (error) throw error;
      made.push(["update", id, table, values]);
      return { id };
    },
    markObsolete: async (_ctx, table, id) => made.push(["away", id, table]),
    changeRecords: async (_ctx, _table, rows) => (made.push(...rows.map((row) => ["csv", row.id])), { changed: rows.length, obsolete: 0, errors: [] })
  };
  return { gate, made };
}

/** The card's changes, one by one: deals 1 and 2 to an amount, deal 3 put away. */
const oneByOne = {
  table: "deals",
  tableName: "Deals",
  as: BOT,
  changes: [
    { id: "1", title: "Deal 1", values: { amount: 10 } },
    { id: "2", title: "Deal 2", values: { amount: 20 } },
    { id: "3", title: "Deal 3", obsolete: true }
  ]
};
const run = (gate, args) => ACTIONS.change_many_records.run({ apps: { gate }, call: {}, chatReaders: null }, args);

test("a record the data gate refuses is left out of a many-records card's changes, the others made, and its line says why", async () => {
  const { gate, made } = dealsGate((id) => (id === "2" ? Object.assign(new Error("Amount is more than the most it may be."), { statusCode: 422 }) : null));
  const said = await run(gate, oneByOne);
  assert.deepEqual(said, {
    kind: "event",
    role: "system",
    body: { text: "Changed 2 records of Deals", detail: "Changed 2 records of Deals, as the card listed. Not changed: Deal 2 (Amount is more than the most it may be.)" }
  });
  assert.deepEqual(made, [["update", "1", "deals", { amount: 10 }], ["away", "3", "deals"]]);
});

test("a server failure while a many-records card makes its changes stops it, and is no record's refusal", async () => {
  const failure = Object.assign(new Error("the database is unreachable"), { statusCode: 500 });
  const { gate, made } = dealsGate((id) => (id === "2" ? failure : null));
  await assert.rejects(run(gate, oneByOne), failure);
  assert.deepEqual(made, [["update", "1", "deals", { amount: 10 }]]);
});

test("a CSV card whose file has a row the change refuses changes nothing, and its line says which row and why", async (context) => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "mercbot-many-records-refused-"));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const real = path.join(folder, "deals.csv");
  const csv = "id,amount\n1,10\n,20\n";
  await writeFile(real, csv);
  const { gate, made } = dealsGate();
  const store = { existingFile: async (_place, wanted) => (wanted === "/files/chat/deals.csv" ? { real } : null) };
  const said = await ACTIONS.change_many_records.run(
    { apps: { gate }, call: {}, chatReaders: null, files: { store }, place: {} },
    { table: "deals", tableName: "Deals", as: BOT, csv: { kind: "change", path: "/files/chat/deals.csv", print: csvPrint(csv) } }
  );
  assert.deepEqual(said, {
    kind: "event",
    role: "system",
    body: { text: "Didn't change Deals", detail: "Nothing was changed in Deals, as a row was refused (row 3: It has no id.)." }
  });
  assert.deepEqual(made, []);
});
