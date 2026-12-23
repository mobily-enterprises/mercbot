import assert from "node:assert/strict";
import fs from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { Readable } from "node:stream";
import test, { after } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { claimJob } from "../../packages/account/src/server/jobs.js";
import { createRetention } from "../../packages/account/src/server/retention.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// Keeping usage (D-73) when it goes wrong or grows: a month of daily totals is dropped only once its archive files read
// back as written and match the database, and only by the server still holding the month's claim (D-15); a month
// longer than a page of rows is archived whole, every row once; recurring tasks' old days go a few thousand at a time
// until none are left (D-132).

const COLUMNS = "workspace_id,day,bot_id,user_id,kind,bot_name,calls,estimated_calls,cache_hit_tokens,cache_miss_tokens,output_tokens,images,seconds,cost_nano,unknown_cost_calls";

// One connection and the account's handles for the file, stopped after every test's own cleanup has run: each test has
// its own home, months and files folder.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const { features } = await ownedHandles(knex, fileCleanup, { "mercbot.account": ACCOUNT_OWNS });
const { resources, systemContext } = features["mercbot.account"];

/** A home of its own, a files folder on a mounted volume, and the account's handles; `retention(...)` builds one server's upkeep. */
async function setup(context) {
  const cleanup = cleanupStack(context);
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `arc-${stamp}`, email: `arc-${stamp}@example.com`, username: `arc${stamp}`, display_name: "Ada" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `arc-${stamp}`, name: `Archive ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  const folder = await tempFolder(cleanup, "mercbot-archive-checks-");
  await writeFile(path.join(folder, ".mercbot-files"), "");
  const env = { MERCBOT_FILES_DIR: folder };
  const retention = ({ server, now, using = knex }) => createRetention({
    resources, systemContext, env, knex: using, archivedColumns: [], filesSync: () => null, server, ...(now ? { now } : {})
  });
  /**
   * The month `monthsBack` months before this one, its partition made (dropped with the test) and `rows` totals rows of
   * the home in it, each its own day and bot: what the archive of it is checked against.
   */
  async function oldMonth(monthsBack, rows) {
    const today = new Date();
    const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - monthsBack, 1)).toISOString().slice(0, 10);
    const month = start.slice(0, 7);
    const table = `usage_daily_${month.replace("-", "")}`;
    await knex.raw("select mercbot_usage_daily_partition(?::date)", [start]);
    cleanup.after(() => knex.raw("drop table if exists ??", [table]));
    await knex.raw(
      `insert into usage_daily (workspace_id, day, bot_id, user_id, kind, bot_name, calls, cost_nano)
       select ?, ?::date + (g % 28), 1 + g / 28, 0, 'premium', 'Scout', 1, g from generate_series(0, ? - 1) g`,
      [home.id, start, rows]
    );
    return { month, start, table, place: path.join(folder, "usage-archive", "daily", month) };
  }
  const partitionRows = async (table) => {
    const { rows } = await knex.raw("select to_regclass(?) as found", [table]);
    return rows[0].found === null ? null : Number((await knex(table).count({ n: "*" }))[0].n);
  };
  const job = (month) => knex("usage_jobs").where({ job: "archive", period: month }).first("state", "server");
  const placeFiles = (place) => readdir(place).catch(() => []);
  return { knex, resources, systemContext, homeId: String(home.id), retention, oldMonth, partitionRows, job, placeFiles };
}

/**
 * The test database's connection as the archive uses it, with `before()` run once before the first statement on
 * `table` whose SQL `when` matches: what another server or a person does meanwhile.
 */
function meanwhile(knex, table, when, before) {
  let done = false;
  return new Proxy(knex, {
    apply(target, self, args) {
      const builder = Reflect.apply(target, self, args);
      if (args[0] !== table) return builder;
      const then = builder.then.bind(builder);
      builder.then = (resolve, reject) => {
        if (done || !when.test(builder.toString())) return then(resolve, reject);
        done = true;
        return Promise.resolve(before()).then(() => then(resolve, reject), reject);
      };
      return builder;
    }
  });
}

test("a month that gains a row while its archive is written is not dropped: the archive doesn't match the database", async (context) => {
  const { knex, homeId, retention, oldMonth, partitionRows, job, placeFiles } = await setup(context);
  const { month, start, table, place } = await oldMonth(20, 3);
  const using = meanwhile(knex, table, /count\(\*\)/u, () => knex("usage_daily").insert({
    workspace_id: homeId, day: start, bot_id: 999, user_id: 0, kind: "premium", bot_name: "Late", calls: 1, cost_nano: 5
  }));
  await assert.rejects(retention({ server: "one", using }).archiveMonth(month), {
    message: `The archive of ${month} doesn't match the database; nothing was dropped.`
  });
  assert.equal(await partitionRows(table), 4, "the partition is kept, every row in it");
  assert.deepEqual(await placeFiles(place), [], "no partial file is left, and no archive file is there");
  assert.deepEqual(await job(month), { state: "running", server: "one" });
});

test("a month whose cost changes while its archive is written is not dropped: the archive's sum doesn't match the database", async (context) => {
  const { knex, retention, oldMonth, partitionRows, job, placeFiles } = await setup(context);
  const { month, table, place } = await oldMonth(21, 3);
  const using = meanwhile(knex, table, /count\(\*\)/u, () => knex(table).where({ bot_id: 1 }).increment("cost_nano", 7));
  await assert.rejects(retention({ server: "one", using }).archiveMonth(month), {
    message: `The archive of ${month} doesn't match the database; nothing was dropped.`
  });
  assert.equal(await partitionRows(table), 3);
  assert.deepEqual(await placeFiles(place), []);
  assert.deepEqual(await job(month), { state: "running", server: "one" });
});

test("a month whose archive file reads back differently from what was written is not dropped", async (context) => {
  const { retention, oldMonth, partitionRows, job, placeFiles } = await setup(context);
  const { month, table, place } = await oldMonth(22, 3);
  // The disk answers other bytes than were written to it.
  const reading = context.mock.method(fs, "createReadStream", () => Readable.from([gzipSync("not what was written\n")]));
  syncBuiltinESMExports();
  context.after(() => {
    reading.mock.restore();
    syncBuiltinESMExports();
  });
  await assert.rejects(retention({ server: "one" }).archiveMonth(month), {
    message: `The archive of ${month} reads back differently from what was written.`
  });
  assert.equal(await partitionRows(table), 3);
  assert.deepEqual(await placeFiles(place), []);
  assert.deepEqual(await job(month), { state: "running", server: "one" });
});

test("a server whose claim on a month another server took while it wrote the archive drops nothing and keeps no file", async (context) => {
  const { knex, resources, systemContext, retention, oldMonth, partitionRows, job, placeFiles } = await setup(context);
  const { month, table, place } = await oldMonth(23, 3);
  // Server one's clock is two hours behind: its claim is past the hour another server waits before taking it over.
  const behind = () => new Date(Date.now() - 2 * 60 * 60 * 1000);
  const using = meanwhile(knex, table, /to_char/u, async () => {
    const taken = await claimJob({
      jobs: resources.usageJobs, job: "archive", period: month, server: "two", at: new Date(), options: { context: systemContext("take over a month's archive, for its test") }
    });
    assert.equal(taken, true, "server two takes the claim over");
  });
  assert.equal(await retention({ server: "one", now: behind, using }).archiveMonth(month), false);
  assert.equal(await partitionRows(table), 3, "the partition is kept");
  assert.deepEqual(await placeFiles(place), [], "its files are never moved into place, and its partial files are gone");
  assert.deepEqual(await job(month), { state: "running", server: "two" });
});

test("a month of 12,000 rows is archived whole, every row once in key order, reading 5,000 at a time", async (context) => {
  const { knex, homeId, retention, oldMonth, partitionRows, placeFiles } = await setup(context);
  const rows = 12_000;
  const { month, start, table, place } = await oldMonth(24, rows);
  const pageReads = new RegExp(`to_char\\(day, 'YYYY-MM-DD'\\) as day.* from "${table}"`, "su");
  let archived;
  const reads = await queriesDuring(knex, async () => {
    archived = await retention({ server: "one" }).archiveMonth(month);
  }, { matching: pageReads });
  assert.equal(archived, true);
  assert.equal(reads, Math.ceil(rows / 5000) + 1, "three full or part pages, then the empty one that ends it");
  assert.equal(await partitionRows(table), null, "then dropped");

  const { details } = await knex("usage_jobs").where({ job: "archive", period: month }).first("details");
  const expectedSum = (rows * (rows - 1)) / 2;
  assert.deepEqual(details.files.map((file) => [file.rows, file.sums]), [[rows, { cost_nano: expectedSum }]]);
  const files = await placeFiles(place);
  assert.equal(files.length, 1);
  const lines = gunzipSync(await readFile(path.join(place, files[0]))).toString().split("\n");
  // Key order: each day, then each bot on it.
  const day = (offset) => new Date(Date.parse(`${start}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const expected = [];
  for (let offset = 0; offset < 28; offset += 1) {
    for (let g = offset; g < rows; g += 28) expected.push(`${homeId},${day(offset)},${1 + Math.floor(g / 28)},0,premium,Scout,1,0,0,0,0,0,0,${g},0`);
  }
  assert.deepEqual(lines, [COLUMNS, ...expected, ""]);
});

test("recurring tasks' days past 13 months are deleted 5,000 at a time until none are left: 5,001 rows in 2 deletes", async (context) => {
  const { knex, homeId, retention } = await setup(context);
  const today = new Date();
  const old = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 14, 3)).toISOString().slice(0, 10);
  await knex.raw(
    "insert into usage_tasks_daily (workspace_id, day, task_kind, task_id, runs) select ?, ?, 'routine', g::text, 1 from generate_series(1, 5001) g",
    [homeId, old]
  );
  let deleted;
  const deletes = await queriesDuring(knex, async () => {
    deleted = await retention({ server: "one" }).dropOldTaskDays();
  }, { matching: /^delete from usage_tasks_daily/u });
  assert.equal(deleted, 5001);
  assert.equal(deletes, 2);
  assert.equal(Number((await knex("usage_tasks_daily").where({ workspace_id: homeId }).count({ n: "*" }))[0].n), 0, "none are left");
});
