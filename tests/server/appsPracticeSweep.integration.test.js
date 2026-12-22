import assert from "node:assert/strict";
import test from "node:test";
import { __testables as anyapiTestables } from "../../packages/apps/src/server/anyapi.js";
import { createPractices } from "../../packages/apps/src/server/practice.js";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// Practice copies (D-71, D-175) as the sweep and a copy's use keep them: a saved test's copy, which has no row, is left
// alone for 10 minutes and cleared after; a copy in use is marked used at most once an hour; a copy whose row went
// mid-call is refused in words; and one sweep clears at most 50 idle copies.

const { practiceTenantOf } = anyapiTestables;
const MINUTE = 60 * 1000;

/** A home with a notes table and an app "Notes" with a draft, its parts wired by hand (appsParts). */
async function notesHome(context, slug, { unique = false } = {}) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const parts = appsParts(home);
  const person = { type: "person", id: home.userId, name: "Pat" };
  await parts.registry.createTable(person, { key: "notes", fields: [{ key: "text", type: "text", required: true, ...(unique && { unique: true }) }] }, home.options);
  await parts.apps.createApp(person, { name: "Notes" }, home.options);
  const screen = { data: { all: { from: "notes" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Text", value: "=row.text" }], empty: "No notes yet: add one." }] };
  assert.deepEqual((await parts.apps.saveDraft(person, "notes", { home: "main", screens: { main: screen } }, "v1", home.options)).errors, []);
  const app = await parts.apps.find("notes", home.options);
  const tables = await parts.registry.loadTables(home.options);
  const count = async (table, where) => Number((await home.knex(table).where(where).count("* as n").first()).n);
  return { ...home, ...parts, person, app, tables, count };
}

test("the sweep leaves a saved test's copy alone for 10 minutes, and clears it once it is older", async (context) => {
  const h = await notesHome(context, "apps-practice-test-copy");
  const startedAt = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now: startedAt });
  const copy = h.practices.forTest(h.tables, h.options);
  assert.equal(copy.id.split("_")[1], startedAt.toString(36), "its id holds its start");
  await h.gate.create({ ...h.ctx(h.person), practice: copy.practice() }, "notes", { text: "Practice note" });
  const tenant = { tenant_id: practiceTenantOf(h.workspaceId, copy.id) };
  const slots = h.tables.length;
  assert.equal(await h.count("any_records", tenant), 1);
  const resources = (await h.knex("any_resource_configs").where(tenant).pluck("resource")).sort();
  assert.deepEqual(resources, h.tables.map((table) => table.id).sort(), "an AnyAPI slot for each of the home's tables, which the sweep finds");

  context.mock.timers.tick(10 * MINUTE - 1);
  await h.practices.sweep();
  assert.deepEqual([await h.count("any_records", tenant), await h.count("any_resource_configs", tenant)], [1, slots], "a copy a test may be using stays");

  context.mock.timers.tick(1);
  await h.practices.sweep();
  assert.deepEqual([await h.count("any_records", tenant), await h.count("any_resource_configs", tenant)], [0, 0], "a copy 10 minutes old, left by a crash, goes");
});

test("a cleared copy leaves none of its unique keys behind", async (context) => {
  const h = await notesHome(context, "apps-practice-unique", { unique: true });
  const startedAt = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now: startedAt });
  const copy = h.practices.forTest(h.tables, h.options);
  await h.gate.create({ ...h.ctx(h.person), practice: copy.practice() }, "notes", { text: "Practice note" });
  const tenant = { tenant_id: practiceTenantOf(h.workspaceId, copy.id) };
  assert.equal(await h.count("any_unique_keys", tenant), 1, "the copy's notes table keeps its text unique");

  context.mock.timers.tick(10 * MINUTE);
  await h.practices.sweep();
  assert.deepEqual([await h.count("any_resource_configs", tenant), await h.count("any_unique_keys", tenant)], [0, 0]);
});

test("a copy in use is marked used at most once an hour", async (context) => {
  const h = await notesHome(context, "apps-practice-touch");
  const first = await h.practices.of(h.app, h.app.draftVersionId, h.options);
  // The copy was last used at a moment the test chooses, and the clock starts there.
  const usedAt = Date.now();
  await h.knex("app_practices").where({ id: first.id }).update({ used_at: new Date(usedAt) });
  context.mock.timers.enable({ apis: ["Date"], now: usedAt });
  const marks = (work) => queriesDuring(h.knex, work, { matching: /^\s*update\s+"app_practices"/iu });
  const use = () => h.practices.of(h.app, h.app.draftVersionId, h.options);

  context.mock.timers.tick(30 * MINUTE);
  assert.equal(await marks(async () => (await use(), await use())), 0, "two uses within the hour write nothing");
  context.mock.timers.tick(30 * MINUTE);
  assert.equal(await marks(use), 0, "an hour to the millisecond still writes nothing");
  context.mock.timers.tick(1);
  assert.equal(await marks(use), 1, "past the hour, one mark");
  const row = await h.knex("app_practices").where({ id: first.id }).first();
  assert.equal(new Date(row.used_at).getTime(), usedAt + 60 * MINUTE + 1, "marked used at the moment of use");
  assert.equal(await marks(use), 0, "a use right after the mark writes nothing");
});

test("ensure refuses a copy whose row went in the middle of a call, in words", async (context) => {
  const h = await notesHome(context, "apps-practice-gone");
  const practice = await h.practices.of(h.app, h.app.draftVersionId, h.options);
  // Reset or the sweep took the copy's row between the call's first read and its copying.
  await h.knex("app_practices").where({ id: practice.id }).del();
  const notes = h.tables.find((table) => table.key === "notes");
  await assert.rejects(h.practices.ensure(practice, h.tables, notes, h.options), {
    statusCode: 409,
    code: "apps_practice_gone",
    message: "This practice data was just reset or cleared. Reload the preview to start again."
  });
  assert.deepEqual(practice.copied, [], "nothing was noted as copied");
});

test("one sweep clears at most 50 idle copies, each in its own transaction, and the next sweep the rest", async () => {
  // AnyAPI and the copies' table as the sweep uses them: 52 idle copies, claimed one at a time until none is left.
  const idle = Array.from({ length: 52 }, (_, index) => ({ id: `p${index + 1}`, workspaceId: "7" }));
  const transactions = [];
  const dropped = [];
  const appPractices = {
    withTransaction: async (_options, work) => {
      transactions.push(transactions.length + 1);
      return work({ trx: `t${transactions.length}` });
    },
    claim: async () => idle.splice(0, 1),
    delete: async (id, txOptions) => dropped.push(`row ${id} in ${txOptions.trx}`)
  };
  const anyapi = {
    clearPractice: async (_homeId, copyId, txOptions, { drop }) => dropped.push(`records of ${copyId} in ${txOptions.trx}${drop ? ", dropped" : ""}`),
    practiceCopies: async () => []
  };
  // The copies' sequence counters (D-334) go with their records: none here.
  const appSequences = { deleteWhere: async () => 0 };
  const practices = createPractices({ resources: { appPractices, appSequences }, anyapi, systemContext: () => ({}) });
  const clearedIn = (from, to, offset) => Array.from({ length: to - from + 1 }, (_, index) => {
    const copy = from + index;
    const trx = `t${copy - offset}`;
    return [`records of p${copy} in ${trx}, dropped`, `row p${copy} in ${trx}`];
  }).flat();

  await practices.sweep();
  assert.deepEqual([transactions.length, dropped.splice(0)], [50, clearedIn(1, 50, 0)]);
  transactions.length = 0;
  await practices.sweep();
  assert.deepEqual([transactions.length, dropped], [3, clearedIn(51, 52, 50)], "the last 2, and a third transaction finding none");
});
