import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// A script's changes are all or nothing (D-140): a button's run that fails leaves none of its records and none of the AI
// work it queued, a run reads what it wrote, and a job has a bigger budget than a button (200 record calls, not 50).

const save = (key, code, kind = "action", settings = {}, outcome = { expect: {} }) => ({
  key, kind, summary: key.replaceAll("_", " "), settings, code,
  tests: [{ name: "runs", input: {}, records: { notes: [] }, ai: { picture: { picture: "1" } }, ...outcome }]
});

test("a script's run is all or nothing, on its own writes, within its kind's budget", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-whole" });
  const { knex, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, {
    context,
    rules: () => scripts
  });
  const [made] = await knex("bots").insert({ made_by: home.userId, workspace_id: home.workspaceId, name: "Otto", color: "#7E57C2" }).returning("id");
  const bot = { id: String(made.id), name: "Otto", archived: false, main: true };
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [bot] });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  const ctx = home.ctx(owner);
  await registry.createTable(owner, { key: "notes", fields: [{ key: "text", type: "text" }, { key: "picture", type: "image" }] }, options);
  await apps.createApp(owner, { name: "Notes" }, options);
  const appId = (await apps.find("notes", options)).id;
  // A saved script is the draft's until it's published (D-139).
  const saved = async (...args) => {
    assert.deepEqual((await scripts.save(owner, "notes", save(...args), options)).errors, []);
    await apps.publish(owner, "notes", {}, options);
  };
  const press = (key) => scripts.runNamed("action", appId, key, {}, { kind: "button" }, null, options);
  const notes = async () => (await gate.read(ctx, "notes", { page: { size: 200 } })).records.length;

  await context.test("a button's run that fails leaves none of its records", async () => {
    await saved("half_done", `async function main() {
      await records.create("notes", { text: "one" });
      await records.create("notes", { text: "two" });
      throw new Error("the third step failed");
    }`, "action", {}, { expectError: "the third step failed" });
    await assert.rejects(press("half_done"), { message: "Something went wrong in “half done”: the third step failed" });
    assert.equal(await notes(), 0, "neither note stays");
  });

  await context.test("a button whose script has a fault says it stopped, changed nothing and who can switch it off; its run keeps the fault", async () => {
    await saved("faulty", `async function main() {
      await records.create("notes", { text: "one" });
      return null.text;
    }`, "action", {}, { expectError: "TypeError" });
    await assert.rejects(press("faulty"), {
      statusCode: 422,
      code: "apps_script_failed",
      message: "“faulty” has a fault and stopped; nothing changed. An owner or admin can switch it off in the Logic tab."
    });
    assert.equal(await notes(), 0, "its note went with it");
    const [run] = await knex("app_script_runs").join("app_scripts", "app_scripts.id", "app_script_runs.script_id")
      .where({ "app_scripts.key": "faulty", "app_scripts.app_id": appId, "app_scripts.draft": false }).select("app_script_runs.error");
    assert.equal(run.error, "TypeError: cannot read property 'text' of null", "the Logic tab shows the Builder the fault");
  });

  await context.test("a rule that refuses with true names itself in the refusal", async () => {
    await saved("quiet_refusal", "async function main() { return { refuse: true }; }", "rule", { table: "notes", on: ["create"] }, {
      input: { action: "create", record: { text: "x" } }, expect: { refuse: true }
    });
    await assert.rejects(gate.create(ctx, "notes", { text: "x" }), {
      statusCode: 400,
      code: "apps_rule_refused",
      message: "“quiet refusal” refused this save."
    });
    await knex("app_scripts").where({ app_id: appId, key: "quiet_refusal" }).delete();
  });

  await context.test("a rule that fails in its own words says them, and one with a fault says it stopped", async () => {
    await saved("says_why", "async function main() { throw new Error(\"the price list is missing\"); }", "rule", { table: "notes", on: ["create"] }, {
      input: { action: "create", record: { text: "x" } }, expectError: "the price list is missing"
    });
    await assert.rejects(gate.create(ctx, "notes", { text: "x" }), {
      statusCode: 400,
      code: "apps_rule_failed",
      message: "A rule (says why) failed: the price list is missing"
    });
    await knex("app_scripts").where({ app_id: appId, key: "says_why" }).delete();
    await saved("rule_fault", "async function main(input) { return input.nothing.here; }", "rule", { table: "notes", on: ["create"] }, {
      input: { action: "create", record: { text: "x" } }, expectError: "TypeError"
    });
    await assert.rejects(gate.create(ctx, "notes", { text: "x" }), {
      statusCode: 400,
      code: "apps_rule_failed",
      message: "“rule fault” has a fault and stopped; nothing changed. An owner or admin can switch it off in the Logic tab."
    });
    await knex("app_scripts").where({ app_id: appId, key: "rule_fault" }).delete();
  });

  await context.test("a run reads what it wrote before it commits", async () => {
    await saved("reads_its_own", `async function main() {
      const made = await records.create("notes", { text: "fresh" });
      const again = await records.get("notes", made.id);
      const listed = await records.list("notes", { where: '=text == "fresh"' });
      return { notify: again.text + " " + listed.length };
    }`, "action", {}, { expect: { notify: "fresh 1" } });
    assert.equal((await press("reads_its_own")).notify, "fresh 1", "it sees what it wrote before it commits");
    assert.equal(await notes(), 1);
  });

  await context.test("a run that fails leaves none of the AI work it queued", async () => {
    await knex("apps").where({ id: appId }).update({ connected_access: JSON.stringify(["ai"]) });
    await saved("picture_then_fail", `async function main() {
      const made = await records.create("notes", { text: "with a picture" });
      await ai.picture({ prompt: "a cat", into: { table: "notes", id: made.id, field: "picture" } });
      throw new Error("changed my mind");
    }`, "action", {}, { expectError: "changed my mind" });
    await assert.rejects(press("picture_then_fail"), { message: "Something went wrong in “picture then fail”: changed my mind" });
    assert.equal(Number((await knex("app_jobs").where({ app_id: appId }).count({ n: "*" }))[0].n), 0, "the picture it queued went with it");
    assert.equal(await notes(), 1);
  });

  await context.test("a button's run makes at most 50 record calls, and a job's more", async () => {
    const many = (count) => `async function main() { for (let n = 0; n < ${count}; n += 1) await records.create("notes", { text: "n" + n }); return {}; }`;
    await saved("sixty", many(60));
    await assert.rejects(press("sixty"), { message: "Something went wrong in “sixty”: at most 50 record calls per run" }, "a button keeps its 50");
    assert.equal(await notes(), 1, "and leaves nothing of them");
    await saved("nightly", many(120), "job", { every: "day", at: "02:00" });
    await knex("app_scripts").where({ app_id: appId, key: "nightly" }).update({ next_run_at: new Date(Date.now() - 1000) });
    await scripts.runDue({ matchChanges: async () => [] });
    const [run] = await knex("app_script_runs").join("app_scripts", "app_scripts.id", "app_script_runs.script_id").where({ "app_scripts.key": "nightly", "app_scripts.app_id": appId }).select("app_script_runs.ok", "app_script_runs.error");
    assert.deepEqual([run.ok, run.error], [true, null], "a job does 120");
    assert.equal(await notes(), 121);
  });

  await context.test("a button's records.updateMany counts each record it changes as one of the run's 50 record calls", async () => {
    const change = (count) => `async function main() {
      const notes = await records.list("notes", { limit: ${count}, sort: "id" });
      await records.updateMany("notes", notes.map((note) => ({ id: note.id, values: { text: "changed" } })));
      return {};
    }`;
    const changed = async () => (await gate.read(ctx, "notes", { page: { size: 200 } })).records.filter((note) => Object.values(note).includes("changed")).length;
    await saved("change_49", change(49));
    await press("change_49");
    assert.equal(await changed(), 49, "a read and 49 changes are the run's 50 calls");
    await saved("change_50", change(50));
    await assert.rejects(press("change_50"), { message: "Something went wrong in “change 50”: at most 50 record calls per run" });
    assert.equal(await changed(), 49, "and changes none of them");
  });

  await context.test("a button's route.order and layers.refresh each count as one of the run's 50 record calls", async () => {
    const calls = (call, count) => `async function main() { for (let n = 0; n < ${count}; n += 1) await ${call}; return {}; }`;
    await saved("route_50", calls("route.order([])", 50));
    assert.deepEqual(await press("route_50"), {});
    await saved("route_51", calls("route.order([])", 51));
    await assert.rejects(press("route_51"), { message: "Something went wrong in “route 51”: at most 50 record calls per run" });
    const nudges = { layers: { refresh: { refreshing: true } }, expect: {} };
    await saved("refresh_51", calls("layers.refresh(\"calendars\")", 51), "action", {}, nudges);
    await assert.rejects(press("refresh_51"), { message: "Something went wrong in “refresh 51”: at most 50 record calls per run" });
  });
});
