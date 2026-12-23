import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts, botDirectoryOf } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { queriesDuring, rowsFrom } from "../support/queryCount.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";

// Bots and pictures for apps' scripts (D-136), on the test database: only buttons and jobs, only when the app's owners
// allowed them, as the run's person, queued as app jobs for the bots' runner (its own test is appAiWork.test.js), with
// the main bot by default, every limit, a draft's preview queuing nothing, and the Logic tab's list read in one query.

test("bots and pictures for apps' scripts", async (context) => {
  const testKnex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => testKnex.destroy());
  // The app jobs' row rule is the bots' records' (botDirectoryOf's stand-in).
  const records = botDirectoryOf(testKnex);
  const home = await appsHome(cleanup, { slug: "apps-ai", knex: testKnex, records });
  const { knex, userId, workspaceId, options } = home;
  const bot = async (name, extra = {}) =>
    String((await knex("bots").insert({ workspace_id: workspaceId, made_by: userId, name, color: "#1E86FC", ...extra }).returning("id"))[0].id);
  const otto = await bot("Otto", { is_main: true });
  await bot("Ida");
  await bot("Old", { archived_at: new Date() });
  const coach = await bot("Coach", { archived_at: new Date() });
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, {
    context,
    rules: () => scripts
  });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), directory: records.directory });
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps });
  cleanup.after(() => scripts.close());
  const actor = { type: "person", id: userId, name: "Pat" };
  await registry.createTable(actor, {
    key: "emails",
    fields: [{ key: "subject", type: "text" }, { key: "verdict", type: "longtext" }, { key: "drawing", type: "image" }, { key: "count", type: "number" }]
  }, options);
  await apps.createApp(actor, { name: "Canary" }, options);
  const appId = (await apps.find("canary", options)).id;
  const mail = await gate.create(home.ctx(actor), "emails", { subject: "Server down" });
  const save = async (key, kind, code, extra = {}, expect = null) => {
    const tests = [{ name: "t", input: {}, ai: { bots: [], work: {}, picture: {} }, expect }];
    const saved = await scripts.save(actor, "canary", { key, kind, summary: key, code, tests, ...extra }, options);
    assert.deepEqual(saved.errors, [], key);
    // A saved script is the draft's until it's published (D-139).
    await apps.publish(actor, "canary", {}, options);
  };
  const press = (key, input = {}, reach = null) => scripts.runNamed("action", appId, key, input, { kind: "button" }, reach, options);
  const jobs = () => knex("app_jobs").where({ workspace_id: workspaceId }).orderBy("id");
  const work = (args) => `async function main(input) { await ai.work(${args}); return null }`;
  const one = `{ task: "Is it urgent?", items: [{ record: { table: "emails", id: input.id }, text: "Server down" }], into: "verdict" }`;

  let batch = null;
  await context.test("a script's ai is refused until the app's owners and admins allow bots and pictures", async () => {
    await save("judge", "action", work(one));
    await assert.rejects(press("judge", { id: mail.id }), { message: "Something went wrong in “judge”: this app may not use bots and pictures: the home's owners and admins allow them in the app's Logic tab", code: "apps_script_failed" });
    await knex("apps").where({ id: appId }).update({ connected_access: JSON.stringify(["ai"]) });
  });

  await context.test("a button queues a batch for the main bot, as the person who pressed it", async () => {
    await press("judge", { id: mail.id });
    [batch] = await jobs();
    assert.deepEqual(
      [batch.kind, batch.app_id, String(batch.bot_id), String(batch.user_id), batch.status, batch.prompt],
      ["ai_batch", appId, otto, userId, "queued", "Is it urgent?"]
    );
    assert.deepEqual(batch.steps, [{ table: "emails", id: mail.id, text: "Server down", into: "verdict", done: false }]);
  });

  await context.test("an app whose own bot is archived gives its work to the main bot", async () => {
    await knex("apps").where({ id: appId }).update({ bot_id: coach });
    try {
      await press("judge", { id: mail.id });
    } finally {
      await knex("apps").where({ id: appId }).update({ bot_id: null });
    }
    const queued = (await jobs()).at(-1);
    await knex("app_jobs").where({ id: queued.id }).del();
    assert.equal(String(queued.bot_id), otto);
  });

  await context.test("a script lists the home's bots and gives work to one by name", async () => {
    await save("named", "action", `async function main(input) { const bots = await ai.bots(); return await ai.work({ bot: "ida", task: "t", items: [{ record: { table: "emails", id: input.id }, text: "x" }], into: "verdict" }).then((queued) => ({ bots, bot: queued.bot })) }`, {}, { bots: [] });
    assert.deepEqual(await press("named", { id: mail.id }), { bots: [{ name: "Otto", isMain: true }, { name: "Ida", isMain: false }], bot: "Ida" });
  });

  await context.test("each request ai can't take is refused with its reason", async () => {
    const refusals = {
      archived: [work(`{ bot: "Old", task: "t", items: [{ record: { table: "emails", id: "1" }, text: "x" }], into: "verdict" }`), "Old is archived, so it can't take work until someone resumes it"],
      unknownBot: [work(`{ bot: "Nobody", task: "t", items: [{ record: { table: "emails", id: "1" }, text: "x" }], into: "verdict" }`), "there's no bot called Nobody in this home"],
      notText: [work(`{ task: "t", items: [{ record: { table: "emails", id: "1" }, text: "x" }], into: "count" }`), 'Emails has no text field "count"'],
      noTable: [work(`{ task: "t", items: [{ record: { table: "nope", id: "1" }, text: "x" }], into: "verdict" }`), "there's no table \"nope\""],
      tooMany: [work(`{ task: "t", items: Array.from({ length: 101 }, () => ({ record: { table: "emails", id: "1" }, text: "x" })), into: "verdict" }`), "items is a list of 1 to 100 { record: { table, id }, text }"],
      longText: [work(`{ task: "t", items: [{ record: { table: "emails", id: "1" }, text: "x".repeat(8001) }], into: "verdict" }`), "item 1's text is over 8000 characters"],
      longTask: [work(`{ task: "t".repeat(2001), items: [{ record: { table: "emails", id: "1" }, text: "x" }], into: "verdict" }`), "the task is 1 to 2000 characters"],
      twice: [`async function main(input) { await ai.work(${one}); await ai.work(${one}); return null }`, "at most 1 ai.work a run"],
      pictureField: [`async function main() { await ai.picture({ prompt: "a bird", into: { table: "emails", id: "1", field: "subject" } }); return null }`, 'Emails has no file or picture field "subject"'],
      sixPictures: [`async function main() { for (let i = 0; i < 6; i += 1) await ai.picture({ prompt: "a bird", into: { table: "emails", id: "1", field: "drawing" } }); return null }`, "at most 5 ai.picture a run"]
    };
    for (const [key, [code, refusal]] of Object.entries(refusals)) {
      await save(key.toLowerCase(), "action", code);
      await assert.rejects(press(key.toLowerCase(), { id: mail.id }), { message: `Something went wrong in “${key.toLowerCase()}”: ${refusal}`, code: "apps_script_failed" }, key);
    }
  });

  await context.test("an app has at most three batches waiting at once, counted in the database", async () => {
    // Two are waiting, the first two buttons': "twice" queued its first in the run its second call failed, and a run that
    // fails leaves nothing it queued (D-140). A third button makes three.
    assert.equal((await jobs()).filter((job) => job.kind === "ai_batch").length, 2);
    await press("judge", { id: mail.id });
    await assert.rejects(press("judge", { id: mail.id }), { message: "Something went wrong in “judge”: this app already has 3 batches for a bot waiting or running: try again once one is done", code: "apps_script_failed" });
    await knex("app_jobs").where({ app_id: appId }).update({ status: "done" });
    await press("judge", { id: mail.id });
  });

  await context.test("a batch is counted and queued under the app's lock, so runs at once on any server queue one after another", async () => {
    // Another server's run holds the app's lock: this one's count waits for it rather than read a number about to change.
    // (No key update: a new job's own reference to the app doesn't wait for it, only the count's lock does.)
    const other = await knex.transaction();
    await other("apps").where({ id: appId }).forNoKeyUpdate().first("id");
    let finished = false;
    const pressing = press("judge", { id: mail.id }).finally(() => (finished = true));
    try {
      const waiting = async () => Number((await knex.raw("select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows[0].n);
      while (!finished && (await waiting()) === 0) await new Promise((resolve) => setImmediate(resolve));
      assert.equal(finished, false, "the run waits for the app's lock before it counts");
    } finally {
      await other.rollback();
      await pressing;
    }
    await knex("app_jobs").where({ app_id: appId }).update({ status: "done" });
  });

  await context.test("a picture is queued into a picture field", async () => {
    await save("draw", "action", `async function main(input) { return await ai.picture({ prompt: "A yellow canary", into: { table: "emails", id: input.id, field: "drawing" } }) }`, {}, {});
    const drawn = await press("draw", { id: mail.id });
    const picture = (await jobs()).at(-1);
    assert.deepEqual([picture.kind, String(drawn.picture), String(picture.bot_id), picture.steps], ["ai_picture", String(picture.id), otto, [{ table: "emails", id: mail.id, into: "drawing", done: false }]]);
  });

  await context.test("a draft's preview queues nothing and names what it would do", async () => {
    const before = (await jobs()).length;
    const practice = { simulated: [] };
    assert.equal(await press("judge", { id: mail.id }, { practice }), null);
    assert.deepEqual(practice.simulated, [{ ai: { bot: "Otto", items: 1 }, script: "judge" }]);
    assert.equal((await jobs()).length, before);
  });

  await context.test("a public app's visitor can't use bots and pictures", async () => {
    const queued = (await jobs()).length;
    await assert.rejects(press("judge", { id: mail.id }, { visitor: { signedIn: false, email: "" }, access: {} }), { message: "Something went wrong in “judge”: bots and pictures are for the home's people: a public app's visitors can't use them", code: "apps_script_failed" });
    assert.equal((await jobs()).length, queued);
  });

  await context.test("a screen's script has no ai", async () => {
    const screen = await scripts.save(actor, "canary", { key: "peek", kind: "source", summary: "peek", code: "async function main() { return await ai.bots() }", tests: [{ name: "t", input: {}, expect: [] }] }, options);
    assert.deepEqual(screen.results.map((result) => [result.passed, result.error]), [[false, "ReferenceError: 'ai' is not defined"]], "a screen's data never spends on AI");
  });

  await context.test("a job queues as its person, and can't once they leave", async () => {
    await save("nightly", "job", `async function main() { await ai.work({ task: "t", items: [{ record: { table: "emails", id: "${mail.id}" }, text: "x" }], into: "verdict" }); return 1 }`, { settings: { every: "day", at: "07:00", timeZone: "Europe/Rome" }, tests: [{ name: "t", input: {}, ai: { work: {} }, expect: 1 }] });
    await knex("app_jobs").where({ app_id: appId }).update({ status: "done" });
    const job = await knex("app_scripts").where({ workspace_id: workspaceId, key: "nightly" }).first();
    const runJob = async () => {
      await knex("app_scripts").where({ id: job.id }).update({ next_run_at: new Date(Date.now() - 1000) });
      await scripts.runDue({ matchChanges: watches.matchChanges });
      return knex("app_script_runs").where({ script_id: job.id }).orderBy("id", "desc").first();
    };
    assert.equal((await runJob()).ok, true);
    assert.equal(String((await jobs()).at(-1).user_id), userId);
    await scripts.forgetPerson(userId, home.job);
    assert.equal((await runJob()).error, "Error: this job has no person to use bots and pictures as (they left the home): switch it off and on again to run it as you");
  });

  await context.test("the Logic tab lists the app's work, done of total and why it failed", async () => {
    await knex("app_jobs").where({ id: batch.id }).update({ status: "failed", error: "The AI provider refused the request." });
    const listed = await scripts.list("canary", {}, options);
    const { created_at: queuedAt } = await knex("app_jobs").where({ id: batch.id }).first("created_at");
    assert.deepEqual(listed.aiWork.find((entry) => entry.id === String(batch.id)), {
      id: String(batch.id), kind: "ai_batch", title: "Canary: Is it urgent?", status: "failed", done: 0, total: 1,
      error: "The AI provider refused the request.", createdAt: queuedAt.toISOString(), finishedAt: null
    });
  });

  await context.test("the Logic tab reads the app's newest 20 the same way however much work it has had", async () => {
    const reads = async () => (await queriesDuring(knex, () => scripts.list("canary", {}, options), { matching: /from "app_jobs"/u }));
    const few = await reads();
    await knex("app_jobs").insert(Array.from({ length: 40 }, () => ({ workspace_id: workspaceId, app_id: appId, kind: "ai_batch", bot_id: otto, user_id: userId, title: "x", prompt: "x", status: "done", steps: JSON.stringify([]) })));
    assert.equal(await reads(), few, "the same reads however much work the app has had");
    const newest = (await knex("app_jobs").where({ app_id: appId }).orderBy("id", "desc").limit(20).pluck("id")).map(String);
    let listed = null;
    const sent = await rowsFrom(knex, "app_jobs", async () => (listed = await scripts.list("canary", {}, options)));
    assert.deepEqual(listed.aiWork.map((entry) => entry.id), newest, "the app's newest 20, newest first");
    // Those 20 and the one row past them JSKIT's page reads to know there are more (queryAll's take), of the app's 47.
    assert.equal(sent, 21, "the database sends a page of 20, never the app's every job");
  });
});
