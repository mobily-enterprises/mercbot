import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import migration from "../../migrations/20270228120000_calendar_secrets_out_of_history.cjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The old Calendar's scripts saved each calendar's Google channel token and sync positions in its cal_calendars table,
// and the records' history (audit_events) kept every value they wrote. The migration blanks those values in that history
// once, in a schema of its own inside a transaction rolled back after: the trail and the apps' tables and fields as they
// are (their columns and indexes), holding entries as earlier releases wrote them.

/** Runs `work` on a schema of the test's own holding audit_events, app_tables and app_fields, rolled back after. */
async function beforeTheMigration(context, work) {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  const schema = `calendar_secrets_${randomBytes(4).toString("hex")}`;
  const trx = await knex.transaction();
  try {
    await trx.raw(`CREATE SCHEMA ${schema}`);
    await trx.raw(`SET LOCAL search_path TO ${schema}`);
    for (const table of ["audit_events", "app_tables", "app_fields"]) await trx.raw(`CREATE TABLE ${table} (LIKE public.${table} INCLUDING ALL)`);
    await work(trx);
  } finally {
    await trx.rollback();
  }
}

const FIELDS = [
  ["f-name", "name"], ["f-token", "channel_token"], ["f-sync", "sync_token"], ["f-page", "page_token"], ["f-channel", "channel_id"]
];

/** Home 7's old Calendar table `t-cal` and an app's `t-other` with a field named channel_token too; home 8's old Calendar `t-cal8`. */
async function oldCalendars(trx) {
  await trx("app_tables").insert([
    { id: "t-cal", workspace_id: 7, key: "cal_calendars", label: "Calendars" },
    { id: "t-other", workspace_id: 7, key: "webhooks", label: "Webhooks" },
    { id: "t-cal8", workspace_id: 8, key: "cal_calendars", label: "Calendars" }
  ]);
  await trx("app_fields").insert([
    ...FIELDS.map(([id, key]) => ({ id, table_id: "t-cal", workspace_id: 7, key, label: key, type: "text" })),
    { id: "o-token", table_id: "t-other", workspace_id: 7, key: "channel_token", label: "Token", type: "text" },
    { id: "g-token", table_id: "t-cal8", workspace_id: 8, key: "channel_token", label: "Token", type: "text" }
  ]);
  const entry = (id, workspace, table, record, action, changes) => ({
    id, workspace_id: workspace, actor: { type: "script", id: "s-1" }, via: { appId: "a-1" }, table_id: table, record_id: record, action, changes
  });
  await trx("audit_events").insert([
    entry(1, 7, "t-cal", "1", "create", { "f-name": [null, "Family"], "f-token": [null, "old-secret"], "f-sync": [null, "t1"], "f-channel": [null, "ch-1"] }),
    entry(2, 7, "t-cal", "1", "update", { "f-sync": ["t1", "t9"], "f-page": [null, "p2"] }),
    entry(3, 7, "t-cal", "1", "update", { "f-token": ["old-secret", "new-secret"], "f-channel": ["ch-1", "ch-2"] }),
    entry(4, 7, "t-cal", "1", "update", { "f-name": ["Family", "Our family"] }),
    entry(5, 7, "t-cal", "1", "obsolete", {}),
    entry(6, 7, "t-other", "1", "create", { "o-token": [null, "kept"] }),
    entry(7, 8, "t-cal8", "4", "create", { "g-token": [null, "other-home-secret"] })
  ]);
}

const trail = async (trx) => (await trx("audit_events").orderBy("id").select("id", "changes")).map((row) => [Number(row.id), row.changes]);

test("an old Calendar's history keeps no channel token or sync position its scripts wrote, in every home, and nothing else changes", async (context) => {
  await beforeTheMigration(context, async (trx) => {
    await oldCalendars(trx);
    await migration.up(trx);
    assert.deepEqual(await trail(trx), [
      [1, { "f-name": [null, "Family"], "f-token": [null, null], "f-sync": [null, null], "f-channel": [null, "ch-1"] }],
      [2, { "f-sync": [null, null], "f-page": [null, null] }],
      [3, { "f-token": [null, null], "f-channel": ["ch-1", "ch-2"] }],
      [4, { "f-name": ["Family", "Our family"] }],
      [5, {}],
      [6, { "o-token": [null, "kept"] }],
      [7, { "g-token": [null, null] }]
    ]);
  });
});

test("running the migration again changes nothing more", async (context) => {
  await beforeTheMigration(context, async (trx) => {
    await oldCalendars(trx);
    await migration.up(trx);
    const once = await trail(trx);
    await migration.up(trx);
    assert.deepEqual(await trail(trx), once);
  });
});
