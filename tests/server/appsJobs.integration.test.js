import assert from "node:assert/strict";
import test from "node:test";
import knexLib from "knex";
import { createTestResourceRuntime } from "@jskit-ai/resource-runtime/test";
import { testDatabaseConfig } from "../support/testDatabase.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { createAppJobs } from "../../packages/apps/src/server/appJobs.js";
import { withPlatformSearch } from "../../packages/apps/src/server/platformTables.js";
import { appJobResource } from "../../packages/apps/src/server/tableResources.js";
import { startAppJobRunner } from "../../packages/bots/src/server/appJobRunner.js";

// Bot tasks from Apps (D-35, D-15): two servers' runners share the queue and each task runs once, each end claiming the
// next at once (their timers are the product's own, which never tick here); a failing task is marked failed.

/**
 * One server's runner parts on its own connection, as the server wires them: apps.jobs (createAppJobs on AppsFeature's
 * app_jobs handle, under its row policy, which takes the bots' chat rule from their records) and the bots' system
 * context the runner claims in (BotsFeature's systemScope).
 * @param {import("knex").Knex} knex
 * @param {{ after: (work: () => unknown) => void }} cleanup the test's, for the records' stop
 */
async function serverOn(knex, cleanup) {
  const records = await startBotRecords(knex, cleanup);
  const runtime = await createTestResourceRuntime({ knex });
  const { appJobs } = await runtime.own("mercbot.apps", withPlatformSearch([appJobResource]), { requires: { records } });
  const systemContext = runtime.declareSystemScope("mercbot.bots", "run the bots' queued work and resume their replies in every home");
  return { jobs: createAppJobs({ appJobs }), systemContext };
}

test("each queued task runs once across servers", async (context) => {
  const config = await testDatabaseConfig();
  const knex = knexLib(config);
  const other = knexLib(config);
  const userId = (await knex("users").orderBy("id").first())?.id;
  const [home] = await knex("workspaces").insert({ slug: `apps-jobs-${Date.now()}`, name: "Jobs test", owner_user_id: userId, is_personal: false }).returning("id");
  const workspaceId = home.id;
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Tess", color: "#1E86FC" }).returning("id");
  // Newest first: the records go before the home and the connections.
  const cleanup = cleanupStack(context);
  cleanup.after(async () => {
    await knex("workspaces").where({ id: workspaceId }).del();
    await Promise.all([knex.destroy(), other.destroy()]);
  });
  const rows = Array.from({ length: 12 }, (_, index) => ({ workspace_id: workspaceId, kind: "handoff", bot_id: bot.id, user_id: userId, title: `Task ${index}`, prompt: index === 5 ? "fail" : "ok" }));
  const ids = (await knex("app_jobs").insert(rows).returning("id")).map((row) => String(row.id));

  // Each runner's first tasks wait at a gate released once both runners hold one, so their runs certainly overlap; the
  // test then waits for the twelfth task's end to be written (apps.jobs' finish), never for time.
  const ran = [];
  const ranBy = { one: [], two: [] };
  let finishedBeforeOverlap = null;
  let bothHoldOne;
  const overlap = new Promise((resolve) => { bothHoldOne = resolve; });
  const finished = [];
  let allFinished;
  const lastFinished = new Promise((resolve) => { allFinished = resolve; });
  const runOn = (runner) => async (job) => {
    ran.push(String(job.id));
    ranBy[runner].push(String(job.id));
    if (ranBy.one.length && ranBy.two.length && finishedBeforeOverlap === null) {
      finishedBeforeOverlap = finished.length;
      bothHoldOne();
    }
    await overlap;
    if (job.prompt === "fail") throw new Error("boom");
  };
  /** One server's runner parts, with its apps.jobs' finish heard once written. */
  const heard = async (knexOfServer) => {
    const server = await serverOn(knexOfServer, cleanup);
    const finish = async (...args) => {
      const written = await server.jobs.finish(...args);
      finished.push(String(args[0].id));
      if (finished.length === ids.length) allFinished();
      return written;
    };
    return { ...server, jobs: { ...server.jobs, finish } };
  };
  const notices = { publish: async () => {}, subscribe: () => () => {} };
  const one = startAppJobRunner({ ...(await heard(knex)), notices, run: runOn("one") });
  const two = startAppJobRunner({ ...(await heard(other)), notices, run: runOn("two") });
  await lastFinished;
  await Promise.all([one.drain(), two.drain()]);

  assert.deepEqual([ranBy.one.length > 0, ranBy.two.length > 0, finishedBeforeOverlap], [true, true, 0], "both servers held a task before any ended");
  assert.deepEqual([...finished].sort(), [...ids].sort(), "every task's end was written once");
  assert.deepEqual([...ran].sort(), [...ids].sort(), "every task ran exactly once");
  const statuses = Object.fromEntries((await knex("app_jobs").whereIn("id", ids).select("id", "status", "finished_at")).map((row) => [String(row.id), row]));
  assert.equal(statuses[ids[5]].status, "failed");
  assert.equal(Object.values(statuses).filter((row) => row.status === "done" && row.finished_at).length, 11);
});
