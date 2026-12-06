import assert from "node:assert/strict";
import test from "node:test";
import { createChangeRecords } from "../../packages/apps/src/server/changeRecords.js";

// A spreadsheet's changes (the bots' bulk changes, changeRecords.js) come in pages of at least one row and at most 500:
// any other is refused before the table's records are read or a transaction opened. The changes themselves are proved in
// appsContactsLayer and appsQueryCounts (integration).

/** changeRecords on a table the person may change, with what it read and opened. */
function changing() {
  const done = [];
  const table = { id: "t1", key: "deals", label: "Deals", fields: [] };
  const reads = {
    guard: { tableAs: async (_ctx, key, how) => (done.push(["table", key, how]), { table, tables: [table] }) },
    apiFor: async () => done.push("records"),
    rowsById: async () => (done.push("rows"), new Map())
  };
  const writes = { withTransaction: async () => done.push("transaction") };
  const changeRecords = createChangeRecords({ reads, checks: {}, writes });
  const ctx = { options: {}, actor: { type: "bot", id: "1", name: "Tess" }, via: { kind: "chat" } };
  return { done, change: (rows) => changeRecords(ctx, "deals", rows).catch((error) => [error.statusCode, error.message, error.code, error.params]) };
}

test("a bulk change with no rows is refused, and nothing is read or opened", async () => {
  const { done, change } = changing();
  assert.deepEqual(await change([]), [400, "There are no rows to change.", "apps_import_empty", {}]);
  assert.deepEqual(await change(undefined), [400, "There are no rows to change.", "apps_import_empty", {}]);
  assert.deepEqual(done, [["table", "deals", { forWrite: true }], ["table", "deals", { forWrite: true }]]);
});

test("a bulk change takes at most 500 rows at a time, and more are refused before anything is read or opened", async () => {
  const { done, change } = changing();
  const rows = (count) => Array.from({ length: count }, (_, index) => ({ id: String(index), values: {} }));
  assert.deepEqual(await change(rows(501)), [400, "At most 500 rows at a time.", "apps_import_too_many", { max: 500 }]);
  assert.deepEqual(done, [["table", "deals", { forWrite: true }]]);
  // 500 go on to the change's transaction (here a stand-in that writes nothing).
  assert.deepEqual(await change(rows(500)), { changed: 0, obsolete: 0, errors: [] });
  assert.deepEqual(done, [["table", "deals", { forWrite: true }], ["table", "deals", { forWrite: true }], "transaction"]);
});
