import assert from "node:assert/strict";
import test from "node:test";
import { createWatches } from "../../packages/apps/src/server/watches.js";
import { GateError } from "../../packages/apps/src/server/validate.js";

// A watch's run reads the records its changes are of, as its maker (D-138). Records they may not read are left out; a
// read that fails for any other reason (a fault, not a refusal) stops the claim, so its transaction rolls back, its
// cursor stays and the loop tries again on its next turn: no change is ever passed over unseen.
const TABLE = { id: "t1", key: "deals", label: "Deals", fields: [{ id: "f1", key: "name", type: "text" }] };
const EVENT = { id: "9", recordId: "5", action: "update", changes: { f1: ["A", "B"] }, actor: { type: "person", name: "Pat" } };

/** Watches whose changes are one page holding EVENT, and whose records are read by `getMany`. */
function watchesReading(getMany) {
  let served = false;
  const repository = { changesBetween: async () => (served ? [] : ((served = true), [EVENT])) };
  return createWatches({ resources: { appWatches: {} }, repository, systemContext: () => ({}), registry: {}, gate: { getMany }, apps: {}, records: {} });
}
const ask = { table: TABLE, on: "any", cursor: "1", horizon: "2", condition: null, skip: () => false, keep: 20, person: "7" };

test("a watch's changes to records its maker may not read are left out", async () => {
  const watches = watchesReading(async () => { throw new GateError(403, "Deals is private.", { code: "apps_table_private" }); });
  assert.deepEqual(await watches.matchChanges({ context: {} }, ask), { matches: [], count: 0 });
});

test("a watch's read that fails for another reason stops the claim, so its changes are read again", async () => {
  const watches = watchesReading(async () => { throw new TypeError("broken"); });
  await assert.rejects(watches.matchChanges({ context: {} }, ask), { name: "TypeError", message: "broken" });
});

/**
 * Two watches on a stand-in home, by id: the first's table can't be read (its read fails as a fault does), the second's
 * can. The claims go as the database's would: the lowest enabled watch with news first, its row as patched.
 */
function twoWatches() {
  const tables = [{ ...TABLE, id: "t_bad" }, { ...TABLE, id: "t_good" }];
  const rows = new Map([
    ["1", { id: "1", workspaceId: "3", chatBotId: "11", createdBy: 7, name: "Broken", tableId: "t_bad", on: "any", condition: null, instructions: "Say so.", enabled: true, cursor: "1", runsInHour: 0, readFailures: 0, pauseReason: null }],
    ["2", { id: "2", workspaceId: "3", chatBotId: "12", createdBy: 7, name: "Fine", tableId: "t_good", on: "any", condition: null, instructions: "Say so.", enabled: true, cursor: "1", runsInHour: 0, readFailures: 0, pauseReason: null }]
  ]);
  const queued = [];
  const context = { forWorkspace: () => ({}) };
  const appWatches = {
    withTransaction: async (options, work) => work(options),
    changeHorizon: async () => "2",
    claim: async ({ filters }) => filters.id.map((id) => rows.get(id)).filter((row) => row.enabled).slice(0, 1).map((row) => ({ ...row })),
    patch: async (id, values) => Object.assign(rows.get(String(id)), values)
  };
  const repository = {
    watchesWithNews: async (horizon) => [...rows.values()].filter((row) => row.enabled && row.cursor !== horizon).map((row) => row.id),
    changesBetween: async ({ after }) => (after ? [] : [EVENT]),
    countedInHour: async () => 0
  };
  const gate = { getMany: async (_reader, tableId) => (tableId === "t_bad" ? Promise.reject(new TypeError("broken")) : new Map([["5", { id: "5", f1: "B" }]])) };
  const watches = createWatches({
    resources: { appWatches }, repository, systemContext: () => context, registry: { loadTables: async () => tables }, gate,
    apps: { queueTask: async (task) => queued.push(task.watchId) }, records: { directory: { seats: async () => [{ chatId: "1", botId: "2" }] } }
  });
  return { watches, rows, queued };
}

// A watch whose records keep failing to be read would be claimed first on every turn, holding up every watch after it
// for good: after three failed tries in a row it's paused, saying why where its watches are listed, and the rest go on.
test("a watch whose records can't be read three times running is paused, saying why, and the watches after it run", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { watches, rows, queued } = twoWatches();
  for (let turn = 0; turn < 4; turn += 1) assert.equal(await watches.evaluateOnce(), true, `turn ${turn + 1}`);
  const [broken, fine] = [rows.get("1"), rows.get("2")];
  assert.deepEqual([broken.enabled, broken.pauseReason, broken.cursor, broken.readFailures], [false, "read_failed", "1", 3]);
  assert.deepEqual([fine.cursor, queued], ["2", ["2"]], "the next watch ran once the broken one was paused");
});
