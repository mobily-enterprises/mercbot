import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { createScripts, jobsRestarter } from "../../packages/apps/src/server/scripts.js";
import { nextSlot } from "../../packages/apps/src/server/scriptSchedule.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";

// A job on the home's time zone (D-308, `timeZone: "home"`): a ready-made app's morning job runs at its hour where the
// home is, whichever home installs it, as it's published, after each run, switched on again and brought back.

const PERTH = { every: "day", at: "07:30", timeZone: "Australia/Perth" };

test("a job on the home's time zone runs at its hour in the home's zone", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-job-zone" });
  const { knex, userId, workspaceId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  const actor = { type: "person", id: userId, name: "Pat" };
  await createHomeZone({ resources }).chooseZone(actor, "Australia/Perth", options);
  scripts = createScripts({ roleOf, resources, repository, systemContext, notices: home.notices, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }) });
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps });
  cleanup.after(() => scripts.close());
  await apps.createApp(actor, { name: "Mornings" }, options);
  const job = () => knex("app_scripts").where({ workspace_id: workspaceId, key: "morning", draft: false }).first();
  // The clock stands still, so each next slot is exactly the one after this moment.
  const now = Date.now();
  const slot = nextSlot(PERTH, new Date(now)).toISOString();
  context.mock.timers.enable({ apis: ["Date"], now });
  context.after(() => context.mock.timers.reset());

  await context.test("published, it is due at 07:30 in the home's zone", async () => {
    const saved = await scripts.save(actor, "mornings", {
      key: "morning",
      kind: "job",
      summary: "Says the time zone it ran in",
      settings: { every: "day", at: "07:30", timeZone: "home" },
      code: "async function main(input) { console.log(input.timeZone); return input.timeZone }",
      tests: [{ name: "says its zone", input: { timeZone: "Australia/Perth" }, expect: "Australia/Perth" }]
    }, options);
    assert.deepEqual(saved.errors, []);
    await apps.publish(actor, "mornings", {}, options);
    assert.equal(new Date((await job()).next_run_at).toISOString(), slot);
  });

  await context.test("it runs with the home's zone as its input's, and moves on to the next 07:30 there", async () => {
    const { id } = await job();
    await knex("app_scripts").where({ id }).update({ next_run_at: new Date(now - 1000) });
    await scripts.runDue({ matchChanges: watches.matchChanges });
    const runs = await knex("app_script_runs").where({ script_id: id }).select("ok", "log");
    assert.deepEqual(runs.map((run) => [run.ok, run.log.trim()]), [[true, "Australia/Perth"]]);
    assert.equal(new Date((await job()).next_run_at).toISOString(), slot);
  });

  await context.test("switched off and on, it is due at 07:30 in the home's zone", async () => {
    await scripts.setEnabled(actor, "mornings", "morning", false, options);
    await knex("app_scripts").where({ id: (await job()).id }).update({ next_run_at: null });
    await scripts.setEnabled(actor, "mornings", "morning", true, options);
    assert.equal(new Date((await job()).next_run_at).toISOString(), slot);
  });

  await context.test("brought back with its app, it is due at 07:30 in the home's zone", async () => {
    const { id, app_id: appId } = await job();
    await knex("app_scripts").where({ id }).update({ next_run_at: null });
    await resources.appScripts.withTransaction(options, (txOptions) => jobsRestarter(resources.appScripts, createHomeZone({ resources }))(appId, txOptions));
    assert.equal(new Date((await job()).next_run_at).toISOString(), slot);
  });
});
