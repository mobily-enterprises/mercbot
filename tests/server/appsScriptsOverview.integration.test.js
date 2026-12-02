import assert from "node:assert/strict";
import test from "node:test";
import { expectFlatQueries } from "@jskit-ai/resource-runtime/test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// BotApp Center's Scripts tab (D-35, D-202) and the home's recurring tasks (D-132) read scripts.overview: every published
// script of the home's apps, in its apps' name order, each with its app's look and its last run. It sends as many
// statements for 10 scripts as for 200, reads nothing of a removed app (D-149), whose scripts and runs stay kept, and
// reads no script's code or tests, which only the Logic tab shows.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const SCRIPTS_AN_APP = 5;
const RUNS_A_SCRIPT = 3;
const CODE_ONLY = "only-the-logic-tab-reads-this";
const pad = (number, width) => String(number).padStart(width, "0");

/** Every row each statement `work` sends answers, as JSON, with what `work` returns. */
async function rowsDuring(knex, work) {
  const rows = [];
  const answered = (response) => rows.push(...(Array.isArray(response) ? response : response?.rows || []).map((row) => JSON.stringify(row)));
  knex.on("query-response", answered);
  try {
    return { answer: await work(), rows };
  } finally {
    knex.removeListener("query-response", answered);
  }
}

test("the Scripts tab, at 10 scripts and at 200", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "scripts-overview" });
  const { knex, userId } = home;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { trustMs: Infinity });
  const scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }) });
  cleanup.after(() => scripts.close());
  const actor = { type: "person", id: userId, name: "Pat" };

  // A home of its own for each size: `size` scripts, five an app, each run three times (the last one failed), and a
  // removed app, first by name, with five scripts and their runs.
  const seeded = new Map();
  async function seed(size) {
    const stamp = `${size}${Math.random().toString(36).slice(2, 8)}`;
    const [row] = await knex("workspaces").insert({ slug: `scripts-overview-${stamp}`, name: "Scripts", owner_user_id: userId, is_personal: false }).returning("id");
    const workspaceId = String(row.id ?? row);
    cleanup.after(() => knex("workspaces").where({ id: workspaceId }).del());
    const count = size / SCRIPTS_AN_APP;
    const live = Array.from({ length: count }, (_, index) => ({
      id: `oa${stamp}${pad(index, 3)}`, workspace_id: workspaceId, slug: `ledger-${index}`, name: `Ledger ${pad(count - index, 3)}`, icon: "receipt", color: "#00696f"
    }));
    const removed = { id: `og${stamp}`, workspace_id: workspaceId, slug: "gone", name: "Aardvark", retired_at: new Date() };
    await knex("apps").insert([...live, removed]);
    const scriptRows = [...live, removed].flatMap((app) => Array.from({ length: SCRIPTS_AN_APP }, (_, index) => ({
      id: `s${app.id}${index}`, workspace_id: workspaceId, app_id: app.id, key: `step_${index}`, summary: `Step ${index} of ${app.name}`,
      code: `async function main() { return "${CODE_ONLY}" }`, tests: JSON.stringify([{ name: CODE_ONLY, input: {}, expect: CODE_ONLY }]), created_by: actor
    })));
    await knex("app_scripts").insert(scriptRows);
    await knex("app_script_runs").insert(scriptRows.flatMap((script) => Array.from({ length: RUNS_A_SCRIPT }, (_, index) => ({
      workspace_id: workspaceId, script_id: script.id, ok: index < RUNS_A_SCRIPT - 1, ms: index, error: index < RUNS_A_SCRIPT - 1 ? null : `run ${index + 1}`
    }))));
    const options = home.memberOptions(userId, { id: workspaceId, slug: `scripts-overview-${stamp}` });
    seeded.set(size, { options, live, removed: [removed.id, ...scriptRows.filter((script) => script.app_id === removed.id).map((script) => script.id)] });
    return seeded.get(size);
  }

  await context.test("it reads 10 scripts and 200 in as many statements", async () => {
    await expectFlatQueries({ environment: process.env, knex, seed, run: ({ options }) => scripts.overview({}, options) });
  });

  const { options, live, removed } = seeded.get(200);
  const { answer, rows } = await rowsDuring(knex, () => scripts.overview({}, options));
  await context.test("it lists the scripts in their apps' name order, each with its app's look and its last run", async () => {
    // In the apps' name order, each app's scripts by key; none of the removed app's.
    const byName = [...live].sort((a, b) => a.name.localeCompare(b.name));
    assert.deepEqual(
      answer.map((script) => [script.app.name, script.key]),
      byName.flatMap((app) => Array.from({ length: SCRIPTS_AN_APP }, (_, index) => [app.name, `step_${index}`]))
    );
    const [first] = answer;
    assert.deepEqual(Object.keys(first).sort(), ["app", "enabled", "id", "key", "kind", "lastRun", "nextRunAt", "settings", "summary"]);
    assert.deepEqual(first.app, { slug: byName[0].slug, name: byName[0].name, icon: "receipt", color: "#00696f", picture: null });
    assert.deepEqual([first.id, first.summary, first.kind, first.enabled, first.lastRun.ok, first.lastRun.error], [`s${byName[0].id}0`, `Step 0 of ${byName[0].name}`, "action", true, false, "run 3"]);
  });
  // What the database answered.
  await context.test("it reads nothing of a removed app or its scripts' runs", async () => {
    assert.deepEqual(rows.filter((row) => removed.some((id) => row.includes(`"${id}"`))), [], "a removed app's rows were read");
  });
  await context.test("it reads no script's code or tests", async () => {
    assert.deepEqual(rows.filter((row) => row.includes(CODE_ONLY)), [], "a script's code or tests were read");
  });
});

test("the Scripts tab answers a job's next run and its last run as ISO times", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "scripts-overview-times" });
  const { knex, workspaceId } = home;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { trustMs: Infinity });
  const scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }) });
  cleanup.after(() => scripts.close());
  const stamp = Math.random().toString(36).slice(2, 8);
  await knex("apps").insert({ id: `ot${stamp}`, workspace_id: workspaceId, slug: "ledger", name: "Ledger" });
  await knex("app_scripts").insert({
    id: `ot${stamp}s`, workspace_id: workspaceId, app_id: `ot${stamp}`, key: "nightly", kind: "job", summary: "Counts",
    code: "async function main() { return 1 }", settings: { every: "day", at: "02:00", timeZone: "UTC" },
    next_run_at: "2026-11-25T02:00:00.123456Z", created_by: { kind: "person" }
  });
  await knex("app_script_runs").insert({ workspace_id: workspaceId, script_id: `ot${stamp}s`, ok: true, ms: 1, started_at: "2026-11-24T02:00:00.654321Z" });
  // As the route sends it (JSON), and as every other time Mercbot answers: ISO, to the millisecond.
  const [job] = JSON.parse(JSON.stringify(await scripts.overview({ kind: "job" }, home.options)));
  assert.deepEqual([job.nextRunAt, job.lastRun.at], ["2026-11-25T02:00:00.123Z", "2026-11-24T02:00:00.654Z"]);
});
