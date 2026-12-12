import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createTestResourceRuntime } from "@jskit-ai/resource-runtime/test";
import { createAppJobs } from "../../packages/apps/src/server/appJobs.js";
import { withPlatformSearch } from "../../packages/apps/src/server/platformTables.js";
import { appJobResource } from "../../packages/apps/src/server/tableResources.js";
import { startBotRecords } from "../support/botRecords.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// App jobs are kept as long as recurring tasks' days (Q14): a finished job (done or failed) from before this month and
// the twelve before it is deleted by the apps' hourly prune, a batch at a time; a queued or running job, however old,
// never is. On a home of the test's own, through the apps feature's app_jobs handle and system scope, as the server
// wires them.

const MONTH_MS = 31 * 24 * 60 * 60 * 1000;
const monthsAgo = (months) => new Date(Date.now() - months * MONTH_MS).toISOString();

/** A home of its own with a bot, and the apps feature's jobs and system scope on the test's connection. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const userId = (await knex("users").orderBy("id").first("id")).id;
  const [home] = await knex("workspaces").insert({ slug: `jobs-prune-${randomBytes(5).toString("hex")}`, name: "Prune", owner_user_id: userId, is_personal: false }).returning("id");
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: home.id, name: "Tess", color: "#1E86FC" }).returning("id");
  context.after(async () => {
    await knex("workspaces").where({ id: home.id }).del();
    await knex.destroy();
  });
  const records = await startBotRecords(knex, context);
  const runtime = await createTestResourceRuntime({ knex });
  const { appJobs } = await runtime.own("mercbot.apps", withPlatformSearch([appJobResource]), { requires: { records } });
  const systemContext = runtime.declareSystemScope("mercbot.apps", "prune old script runs and finished app jobs in every home");
  const jobs = createAppJobs({ appJobs });
  /** Inserts jobs a thousand at a time: `status` and how many months ago it was due and finished. */
  const insert = async (count, status, months, title) => {
    const rows = Array.from({ length: count }, () => ({
      workspace_id: home.id, kind: "handoff", bot_id: bot.id, user_id: userId, title, prompt: "x", status,
      run_after: monthsAgo(months), created_at: monthsAgo(months),
      finished_at: status === "done" || status === "failed" ? monthsAgo(months) : null
    }));
    for (let at = 0; at < rows.length; at += 1000) await knex("app_jobs").insert(rows.slice(at, at + 1000));
  };
  const left = async () => (await knex("app_jobs").where({ workspace_id: home.id }).groupBy("title").orderBy("title").select("title").count({ n: "*" }))
    .map((row) => [row.title, Number(row.n)]);
  const prune = () => jobs.prune({ context: systemContext("prune finished app jobs") });
  /**
   * A prune's answer, and how many reads of finished jobs to delete it sent (those filtered on finished_at): one a batch,
   * until one comes back short.
   */
  const pruneCounted = async () => {
    const { answer, queries } = await queriesAndAnswer(knex, prune, { matching: /^select\b[\s\S]*"app_jobs"\."finished_at" < /u });
    return { deleted: answer, reads: queries };
  };
  return { insert, left, prune, pruneCounted };
}

test("a few jobs: only finished ones past 13 months are deleted, never a queued or running one", async (context) => {
  const { insert, left, pruneCounted } = await setup(context);
  await insert(1, "done", 14, "old done");
  await insert(1, "failed", 14, "old failed");
  await insert(1, "queued", 14, "old queued");
  await insert(1, "running", 14, "old running");
  await insert(1, "done", 2, "recent done");
  await insert(1, "failed", 2, "recent failed");
  assert.deepEqual(await pruneCounted(), { deleted: 2, reads: 1 }, "one batch, short of 1,000");
  assert.deepEqual(await left(), [["old queued", 1], ["old running", 1], ["recent done", 1], ["recent failed", 1]]);
});

test("many jobs: every finished one past 13 months is deleted, a batch at a time, and the rest are kept", async (context) => {
  const { insert, left, prune, pruneCounted } = await setup(context);
  await insert(4500, "done", 14, "old done");
  await insert(500, "failed", 20, "old failed");
  await insert(30, "queued", 14, "old queued");
  await insert(300, "done", 11, "recent done");
  assert.deepEqual(await pruneCounted(), { deleted: 5000, reads: 6 }, "five batches of 1,000, then one that finds none");
  assert.deepEqual(await left(), [["old queued", 30], ["recent done", 300]]);
  assert.equal(await prune(), 0, "a second prune finds nothing more");
});
