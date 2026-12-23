import assert from "node:assert/strict";
import test from "node:test";
import { __testables as anyapiTestables } from "../../packages/apps/src/server/anyapi.js";
import { createAppTests } from "../../packages/apps/src/server/appTests.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome, botDirectoryOf } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// An app's own tests (D-175), replayed on the test database: each on a practice copy of its own that no other test and
// no person's preview ever sees, with nothing sent, within a budget; Publish waits for them, and so does a template's
// update.

const { practiceTenantOf, tenantOf } = anyapiTestables;

/** A pantry: things to buy, typed in and ticked off, and a button that asks a bot. */
const PANTRY = Object.freeze({
  home: "list",
  screens: {
    list: {
      data: { all: { from: "items", where: "=got != true", sort: "name" } },
      content: [
        { type: "input", label: "Add", icon: "add", onEnter: [{ create: { table: "items", values: { name: "=input.value", got: false } } }, { notify: '="Added " + input.value' }] },
        {
          type: "list",
          rows: "=data.all",
          title: "=row.name",
          leading: { checkbox: { checked: "=row.got", do: [{ update: { record: "=row", set: { got: true } } }], undo: [{ update: { record: "=row", set: { got: false } } }] } },
          trailing: { button: { label: "Ask", do: [{ askBot: { bot: "Otto", task: '="Where is the " + row.name' } }] } },
          empty: "Nothing to get."
        }
      ]
    },
    done: { parent: "list", content: [{ type: "text", value: "All done", size: "body" }] }
  }
});
const tickTest = { name: "Ticking milk gets it", given: [{ table: "items", values: { name: "Milk", got: false } }], steps: [{ press: "(tick)", row: { name: "Milk" }, expect: { saved: [{ table: "items", action: "update", values: { got: true } }] } }], expect: { hides: ["Milk"] } };
const addTest = { name: "Typing milk adds it", steps: [{ press: "Add (Enter)", typed: "milk", expect: { saved: [{ table: "items", action: "create", values: { name: "milk", got: false } }], notify: "Added milk" } }], expect: { shows: ["milk"] } };

/** A home with the pantry's table and a bot named Otto, and the app saved as a draft with `tests`. */
async function pantryHome(context, slug, tests = [addTest, tickTest]) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug, knex, records: botDirectoryOf(knex) });
  const { userId, workspaceId, options, apps: capability } = home;
  await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Otto", color: "#1E86FC" });
  const person = { type: "person", id: String(userId), name: "Pat" };
  const ctx = { options, userId, actor: person, via: { kind: "data" } };
  await capability.registry.createTable(person, { key: "items", fields: [{ key: "name", type: "text", required: true }, { key: "got", type: "yesno" }] }, options);
  await capability.apps.createApp(person, { name: "Pantry" }, options);
  const save = async (definition = { ...PANTRY, tests }, summary = "Pantry") => {
    const saved = await capability.apps.saveDraft(person, "pantry", definition, summary, options);
    assert.deepEqual(saved.errors, []);
  };
  await save();
  const count = async (table, where = {}) => Number((await knex(table).where(where).count("* as n").first()).n);
  return { ...home, knex, capability, person, ctx, save, count };
}

test("a test that passes: its steps press and type, and what they save and show is what it says", async (context) => {
  const { capability, ctx } = await pantryHome(context, "tests-pass");
  const outcome = await capability.appTests.run(ctx, { slug: "pantry" });
  assert.deepEqual(outcome, {
    passed: true,
    total: 2,
    ran: 2,
    line: "Tests: 2 of 2 pass",
    results: [{ name: "Typing milk adds it", ok: true }, { name: "Ticking milk gets it", ok: true }]
  });
});

test("a failing expectation comes back in words: the test, its step, what was expected and what happened", async (context) => {
  const wrong = { name: "Typing bread adds it", steps: [{ press: "Add (Enter)", typed: "milk", expect: { saved: [{ table: "items", action: "create", values: { name: "Bread" } }] } }] };
  const { capability, ctx } = await pantryHome(context, "tests-fail", [wrong, { name: "Nothing is saved by looking", steps: [{ screen: "list", expect: { saved: [{ table: "items", action: "create" }] } }] }, addTest]);
  const outcome = await capability.appTests.run(ctx, { slug: "pantry" });
  assert.deepEqual(outcome.results, [
    { name: "Typing bread adds it", ok: false, step: 1, why: 'Test "Typing bread adds it", step 1: expected a create in items with name Bread; it saved a create in items (got false and name milk) instead.' },
    { name: "Nothing is saved by looking", ok: false, step: 1, why: 'Test "Nothing is saved by looking", step 1: expected a create in items; none was saved.' },
    { name: "Typing milk adds it", ok: true }
  ]);
  assert.deepEqual([outcome.passed, outcome.line, capability.appTests.failureOf(outcome)], [false, "Tests: 1 of 3 pass", outcome.results[0].why]);
  const shown = await capability.appTests.run(ctx, { slug: "pantry", tests: [{ name: "Sees bread", steps: [{ press: "Add (Enter)", typed: "milk", expect: { shows: ["bread"] } }] }, { name: "Hides milk", steps: [{ press: "Add (Enter)", typed: "milk", expect: { hides: ["milk"], notify: "Added bread" } }] }, { name: "Ends elsewhere", steps: [{ press: "Add (Enter)", typed: "milk", expect: { screen: "done" } }] }, { name: "Sees bread at the end", steps: [{ press: "Add (Enter)", typed: "milk" }], expect: { shows: ["bread"] } }] });
  assert.deepEqual(shown.results.map((result) => result.why), [
    'Test "Sees bread", step 1: expected the screen list to show "bread"; it shows "Add", "milk".',
    'Test "Hides milk", step 1: expected the screen list not to show "milk", but it does.',
    'Test "Ends elsewhere", step 1: expected to end on the screen done; it ended on list.',
    // A test's own expect, after its steps, is checked on the screen its last step leaves.
    'Test "Sees bread at the end", step 1: expected the screen list to show "bread"; it shows "Add", "milk".'
  ]);
  const notice = await capability.appTests.run(ctx, { slug: "pantry", tests: [{ name: "Wrong notice", steps: [{ press: "Add (Enter)", typed: "milk", expect: { notify: "Added bread" } }] }] });
  assert.equal(notice.results[0].why, 'Test "Wrong notice", step 1: expected the notice "Added bread"; it said "Added milk".');
});

// What a run reads that its tests don't change is read once for the run: who runs them (their role in the home, which
// every read and save of a private table asks) and the rules a save runs (the app's scripts). Twice the tests then read
// them no more often.
test("a run reads the person's role and the saves' rules once, however many tests it runs", async (context) => {
  const { capability, ctx, knex } = await pantryHome(context, "tests-read-once");
  const reads = async (tests) => {
    const counts = {};
    for (const [name, matching] of [["role", /from "workspace_memberships"/u], ["rules", /from "app_scripts"/u]]) {
      counts[name] = await queriesDuring(knex, async () => {
        const outcome = await capability.appTests.run(ctx, { slug: "pantry", tests });
        assert.equal(outcome.passed, true, JSON.stringify(outcome.results));
      }, { matching });
    }
    return counts;
  };
  const two = await reads([tickTest, addTest]);
  const four = await reads([tickTest, addTest, tickTest, addTest]);
  assert.ok(two.role >= 1 && two.rules >= 1, JSON.stringify(two));
  assert.deepEqual(four, two);
});

test("two tests don't see each other's changes, and nothing real changes: not the records, the audit trail or the draft's own practice copy", async (context) => {
  const { capability, ctx, knex, workspaceId, count } = await pantryHome(context, "tests-isolated", [
    addTest,
    { name: "The next test starts empty", steps: [{ screen: "list", expect: { hides: ["milk"] } }] },
    { name: "Even after a tick", given: [{ table: "items", values: { name: "Eggs", got: false } }], steps: [{ press: "(tick)", row: { name: "Eggs" }, expect: { saved: [{ table: "items", action: "update" }] } }] },
    { name: "Eggs are gone from it", steps: [{ screen: "list", expect: { hides: ["Eggs"], shows: ["Nothing to get."] } }] }
  ]);
  const { practices } = capability;
  // The person's own preview of the draft has practice records, which a run must leave as they are.
  const draft = await capability.apps.get("pantry", { version: "draft" }, ctx.options);
  const mine = await practices.of(draft.app, draft.version.id, ctx.options);
  await capability.trial.tryScreen(ctx, { slug: "pantry", press: "Add (Enter)", typed: "bread" });
  const tenantRows = async () => count("any_records", { tenant_id: practiceTenantOf(workspaceId, mine.id) });
  const [practiceBefore, auditsBefore] = [await tenantRows(), await count("audit_events", { workspace_id: workspaceId })];
  assert.equal(practiceBefore, 1);
  const outcome = await capability.appTests.run(ctx, { slug: "pantry" });
  assert.deepEqual(outcome.results.map((result) => [result.name, result.ok]), [
    ["Typing milk adds it", true],
    ["The next test starts empty", true],
    ["Even after a tick", true],
    ["Eggs are gone from it", true]
  ]);
  assert.equal(await tenantRows(), practiceBefore, "the person's practice copy is as it was");
  assert.equal(await count("audit_events", { workspace_id: workspaceId }), auditsBefore, "nothing was audited");
  assert.equal(await count("any_records", { tenant_id: tenantOf(workspaceId) }), 0, "no live record was made");
  // A test's own copy is dropped when the run ends: none of its records or slots are left.
  const left = await knex("any_resource_configs").whereLike("tenant_id", `${tenantOf(workspaceId)}:p:x_%`).count("* as n").first();
  assert.equal(Number(left.n), 0);
  const strays = await knex("any_records").whereLike("tenant_id", `${tenantOf(workspaceId)}:p:x_%`).count("* as n").first();
  assert.equal(Number(strays.n), 0);
});

test("practice mode: a button that would ask a bot sends nothing, and the test says it would have", async (context) => {
  const asks = { name: "Asking Otto", given: [{ table: "items", values: { name: "Milk", got: false } }], steps: [{ press: "Ask", row: { name: "Milk" }, expect: { saved: [] } }] };
  const { capability, ctx, count, workspaceId } = await pantryHome(context, "tests-practice", [asks]);
  const outcome = await capability.appTests.run(ctx, { slug: "pantry" });
  assert.deepEqual(outcome.results, [{ name: "Asking Otto", ok: true, wouldHave: ["asked Otto: Where is the Milk"] }]);
  assert.equal(await count("app_jobs", { workspace_id: workspaceId }), 0, "no task was queued");
});

test("the budget: a test past its 5 seconds stops, and the run past its 60 stops there and says so", async (context) => {
  const tests = Array.from({ length: 15 }, (_, index) => ({ name: `Typing ${index}`, steps: [{ press: "Add (Enter)", typed: `milk ${index}`, expect: { notify: "Added" } }] }));
  const slow = { name: "A slow one", steps: [{ press: "Add (Enter)", typed: "a", expect: { notify: "Added" } }, { press: "Add (Enter)", typed: "b", expect: { notify: "Added" } }, { press: "Add (Enter)", typed: "c", expect: { notify: "Added" } }] };
  const { capability, ctx } = await pantryHome(context, "tests-budget", [slow, ...tests]);
  // The clock the budgets are counted on moves with each step, as a slow screen would.
  let clock = 0;
  const stepTakes = (ms) => ({ ...capability.trial, tryScreen: async (...args) => { const answer = await capability.trial.tryScreen(...args); clock += ms; return answer; } });
  const timed = (ms) => createAppTests({ apps: capability.apps, trial: stepTakes(ms), gate: capability.gate, practices: capability.practices, now: () => clock });
  const outcome = await timed(2600).run(ctx, { slug: "pantry", only: "A slow one" });
  assert.deepEqual(outcome.results, [{ name: "A slow one", ok: false, step: 3, why: 'Test "A slow one", step 3: it took longer than its 5 seconds, so it was stopped before this step: keep a test to one thing.' }]);
  clock = 0;
  const whole = await timed(4900).run(ctx, { slug: "pantry", tests });
  assert.equal(whole.passed, false);
  assert.equal(whole.ran, 13);
  assert.equal(whole.stopped, "Stopped after 60 seconds: 13 of 15 tests ran, and the rest didn't.");
  assert.equal(whole.line, "Tests: 13 of 15 pass");
  assert.deepEqual(whole.results.slice(13), [
    { name: "Typing 13", ok: false, why: 'Test "Typing 13" didn\'t run: the app\'s tests ran out of their 60 seconds.' },
    { name: "Typing 14", ok: false, why: 'Test "Typing 14" didn\'t run: the app\'s tests ran out of their 60 seconds.' }
  ]);
});

test("Publish is refused while a test fails, naming it with its code, and goes through once it's fixed", async (context) => {
  const broken = { name: "Typing bread adds it", steps: [{ press: "Add (Enter)", typed: "milk", expect: { saved: [{ table: "items", action: "create", values: { name: "Bread" } }] } }] };
  const { capability, ctx, save, options } = await pantryHome(context, "tests-publish", [addTest, broken]);
  await assert.rejects(capability.publishDraft(ctx, "pantry", {}), (error) => {
    assert.equal(error.code, "apps_tests_failing");
    assert.equal(error.statusCode, 409);
    assert.match(error.message, /^Not published: Test "Typing bread adds it", step 1: expected a create in items with name Bread; it saved a create in items \(got false and name milk\) instead\. Tests: 1 of 2 pass\. Ask the Builder to fix the app or the test, then publish again\.$/u);
    assert.deepEqual(error.params, { test: "Typing bread adds it", step: 1, why: 'Test "Typing bread adds it", step 1: expected a create in items with name Bread; it saved a create in items (got false and name milk) instead.', line: "Tests: 1 of 2 pass" });
    return true;
  });
  assert.equal((await capability.apps.get("pantry", {}, options)).definition, null, "still not published");
  await save({ ...PANTRY, tests: [addTest, { ...broken, steps: [{ ...broken.steps[0], expect: { saved: [{ table: "items", action: "create", values: { name: "milk" } }] } }] }] });
  const published = await capability.publishDraft(ctx, "pantry", {});
  assert.equal(published.number, 1);
  assert.equal((await capability.apps.get("pantry", {}, options)).definition.tests.length, 2, "the tests were published with the app");
});

// A template's update (D-169): the new version's tests run on its draft; one that fails changes nothing and the Builder steps in.
const { TEMPLATES } = __testables;
const labTemplate = (key, tests) => {
  const template = {
    key,
    name: `Lab ${key}`,
    glyph: "science",
    color: "#1E86FC",
    audiences: ["personal"],
    description: "A template of the tests' update.",
    tables: [{ key: "lab_notes", fields: [{ key: "name", type: "text", required: true }] }],
    definition: { home: "main", screens: { main: { data: { all: { from: "lab_notes", sort: "name" } }, content: [{ type: "input", label: "Note", icon: "add", onEnter: [{ create: { table: "lab_notes", values: { name: "=input.value" } } }] }, { type: "list", rows: "=data.all", title: "=row.name", empty: "No notes." }] } }, ...(tests ? { tests } : {}) },
    upgrades: []
  };
  TEMPLATES.push(template);
  return template;
};
const LAB_PASSES = { name: "A note is added", steps: [{ press: "Note (Enter)", typed: "Call Ana", expect: { saved: [{ table: "lab_notes", action: "create", values: { name: "Call Ana" } }], shows: ["Call Ana"] } }] };
const LAB_FAILS = { name: "A note is shouted", steps: [{ press: "Note (Enter)", typed: "Call Ana", expect: { shows: ["CALL ANA!"] } }] };

async function labHome(context, slug) {
  const turns = [];
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const connected = { ...NO_CONNECTED_APPS, builderTakesOver: async (options, turn) => turns.push(turn) };
  const home = await appsHome(cleanup, { slug, knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": connected } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const template = labTemplate(slug);
  cleanup.after(() => { TEMPLATES.splice(TEMPLATES.indexOf(template), 1); });
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app } = await home.apps.installTemplate(ctx, template.key);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  return { ...home, knex, template, ctx, app, turns, appRow: () => knex("apps").where({ id: app.id }).first("template_version", "forked_at", "live_version_id", "draft_version_id") };
}

test("a template update whose new tests fail changes nothing, warns the person and hands the app to the Builder", async (context) => {
  const lab = await labHome(context, "tests-update-fails");
  const before = await lab.appRow();
  lab.template.definition = { ...lab.template.definition, tests: [LAB_PASSES, LAB_FAILS] };
  const result = await lab.apps.takeTemplateUpdate(lab.app.slug, lab.ctx.actor, lab.options);
  assert.equal(result.updated, false);
  assert.equal(result.failed, true);
  assert.equal(result.warning, "Lab tests-update-fails's update doesn't fit this home as it is, so nothing changed: Lab tests-update-fails and its records are as they were. " +
    'What didn\'t fit: its tests don\'t pass in this home: Test "A note is shouted", step 1: expected the screen main to show "CALL ANA!"; it shows "Note", "Call Ana". ' +
    "Mercbot, your Builder, is taking over in its chat for Lab tests-update-fails: it explains what went wrong and finishes the update with you, " +
    "changing nothing until you say yes. That's AI work, counted in Spending.");
  assert.equal(lab.turns.length, 1, "the Builder was handed the update");
  assert.equal(lab.turns[0].text, [
    "I pressed Update on Lab tests-update-fails, and its template's new version doesn't fit this home as it is, so nothing changed: Lab tests-update-fails is as it was, with its records, and still follows its template.",
    'What didn\'t fit: its tests don\'t pass in this home: Test "A note is shouted", step 1: expected the screen main to show "CALL ANA!"; it shows "Note", "Call Ana".',
    "Please explain what went wrong, in plain words. Then finish the update by hand: template_compare first, then, when I say yes, template_update, fixing what doesn't fit in its draft. Change nothing until I say yes."
  ].join("\n\n"));
  const after = await lab.appRow();
  assert.deepEqual([after.live_version_id, after.draft_version_id, after.template_version, after.forked_at], [before.live_version_id, null, before.template_version, null], "the app is as it was");
  assert.equal((await lab.apps.apps.get(lab.app.slug, {}, lab.options)).definition.tests, undefined);
});

// Get BotApps' Install publishes the app at once (D-293), its tests first, as every publishing runs them (D-175): one
// whose tests fail stays the draft it is, and the install stands, answering why in publishing's own words.
test("a template installed from Get BotApps whose tests fail stays a draft, and its install says why", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "tests-install-fails", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const template = labTemplate("tests-install-fails", [LAB_PASSES, LAB_FAILS]);
  cleanup.after(() => { TEMPLATES.splice(TEMPLATES.indexOf(template), 1); });
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace, role: "owner" } });
  const installed = await owner("POST", `/api/w/${home.workspace.slug}/apps-templates/${template.key}/install`, {});
  assert.equal(installed.status, 200, JSON.stringify(installed.body));
  assert.deepEqual([installed.body.errors, installed.body.published, installed.body.publishError], [[], false,
    'Not published: Test "A note is shouted", step 1: expected the screen main to show "CALL ANA!"; it shows "Note", "Call Ana". ' +
      "Tests: 1 of 2 pass. Ask the Builder to fix the app or the test, then publish again."]);
  const row = await knex("apps").where({ id: installed.body.app.id }).first("live_version_id", "draft_version_id");
  assert.deepEqual([row.live_version_id, typeof row.draft_version_id], [null, "string"], "a draft, never published");
});

test("a template update whose new tests pass goes through, with its tests in the app", async (context) => {
  const lab = await labHome(context, "tests-update-passes");
  lab.template.definition = { ...lab.template.definition, tests: [LAB_PASSES] };
  const result = await lab.apps.takeTemplateUpdate(lab.app.slug, lab.ctx.actor, lab.options);
  assert.deepEqual(result, { updated: true, forked: false });
  assert.deepEqual((await lab.apps.apps.get(lab.app.slug, {}, lab.options)).definition.tests, [LAB_PASSES]);
  assert.equal(lab.turns.length, 0);
  // The tests ran in the update's own transaction, and left no copy of theirs behind.
  const left = await lab.knex("any_records").whereLike("tenant_id", `${tenantOf(lab.workspaceId)}:p:x_%`).count("* as n").first();
  assert.equal(Number(left.n), 0);
});

// An update runs the app's tests when it changes what they run on: its screens (its tests with them), its scripts or its
// tables. One that changes none of them leaves the app as its tests last found it, so it runs none.
test("a template update that changes none of the app's screens, scripts or tables runs none of its tests", async (context) => {
  const lab = await labHome(context, "tests-update-unchanged");
  lab.template.definition = { ...lab.template.definition, tests: [LAB_PASSES] };
  assert.equal((await lab.apps.updateFromTemplate(lab.ctx, lab.app.slug)).tests.line, "Tests: 1 of 1 pass", "a new test: they run");
  assert.equal((await lab.apps.updateFromTemplate(lab.ctx, lab.app.slug)).tests, null, "nothing changed: none ran");
});

test("a template update's test that presses a button running a script writes in the update's own transaction", async (context) => {
  const lab = await labHome(context, "tests-update-script");
  // The new version: notes' names are unique, and a button's script adds one or counts it again; its test starts with a
  // note and types it again, as Shopping's starts with milk and adds milk (the script must see the note its test made).
  const noteTable = { key: "lab_notes", fields: [{ key: "name", type: "text", required: true, unique: true }, { key: "times", type: "number" }] };
  const add = { key: "add_note", kind: "action", summary: "Adds a note", code: "async function main(input) { const [had] = await records.list('lab_notes', { where: '=name == params.name', params: { name: input.text } }); if (had) { await records.update('lab_notes', had.id, { times: (had.times || 1) + 1 }); return 'again' } await records.create('lab_notes', { name: input.text, times: 1 }); return 'added' }", tests: [{ name: "adds", input: { text: "Buy milk" }, records: { lab_notes: [] }, expect: "added" }, { name: "counts again", input: { text: "Buy milk" }, records: { lab_notes: [{ name: "Buy milk", times: 1 }] }, expect: "again" }] };
  lab.template.tables = [noteTable];
  lab.template.scripts = [add];
  lab.template.definition = {
    ...lab.template.definition,
    screens: { main: { ...lab.template.definition.screens.main, content: [{ type: "input", label: "Note", icon: "add", onEnter: [{ runScript: { script: "add_note", input: { text: "=input.value" } } }] }, lab.template.definition.screens.main.content[1]] } },
    tests: [{ name: "A note is added by its script", given: [{ table: "lab_notes", values: { name: "Call Ana", times: 1 } }], steps: [{ press: "Note (Enter)", typed: "Call Ana", expect: { saved: [{ table: "lab_notes", action: "update", values: { times: 2 } }], shows: ["Call Ana"] } }] }]
  };
  // A script writing on a connection of its own would wait for the update's own locks past its run's time (30 seconds):
  // its step fails, and the update with it.
  const result = await lab.apps.takeTemplateUpdate(lab.app.slug, lab.ctx.actor, lab.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
});

test("a test about dates runs on the day it gives, in its screens' filters and its scripts alike, whatever day it's replayed", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const { options, apps: capability, userId } = await appsHome(cleanup, { slug: "tests-day", knex, records: botDirectoryOf(knex) });
  const person = { type: "person", id: String(userId), name: "Pat" };
  await capability.registry.createTable(person, { key: "chores", fields: [{ key: "name", type: "text", required: true }, { key: "due", type: "date" }] }, options);
  await capability.apps.createApp(person, { name: "Chores" }, options);
  const saved = await capability.scripts.save(person, "chores", { key: "day", kind: "source", summary: "Today, as scripts see it", code: "async function main() { return [{ id: '1', name: 'Script says ' + today() }] }", tests: [{ name: "a day", input: {}, records: {}, today: "2026-03-01", expect: [{ id: "1", name: "Script says 2026-03-01" }] }] }, options);
  assert.deepEqual(saved.errors, []);
  // Due today or earlier is due: on 2026-01-10, the chore due the 9th is, the one due the 11th isn't, whatever today really is.
  const definition = {
    home: "due",
    screens: { due: { data: { due: { from: "chores", where: "=due <= today()" }, day: { script: "day", input: {} } }, content: [
      { type: "list", rows: "=data.due", title: "=row.name", empty: "Nothing due." },
      { type: "list", rows: "=data.day", title: "=row.name", empty: "No day." }
    ] } },
    tests: [{
      name: "What's due on the 10th",
      today: "2026-01-10",
      given: [{ table: "chores", values: { name: "Water the ferns", due: "2026-01-09" } }, { table: "chores", values: { name: "Clean the oven", due: "2026-01-11" } }],
      steps: [{ expect: { shows: ["Water the ferns", "Script says 2026-01-10"], hides: ["Clean the oven"] } }]
    }]
  };
  assert.deepEqual((await capability.apps.saveDraft(person, "chores", definition, "Chores", options)).errors, []);
  const outcome = await capability.appTests.run({ options, userId, actor: person, via: { kind: "data" } }, { slug: "chores" });
  assert.equal(outcome.passed, true, JSON.stringify(outcome.results));
  // A day that isn't one is refused, saying what to give.
  const wrong = await capability.apps.saveDraft(person, "chores", { ...definition, tests: [{ ...definition.tests[0], today: "10 Jan" }] }, "Chores", options);
  assert.deepEqual(wrong.errors.map((error) => error.path), ["tests[0].today"]);
});

test("a tryout hides what's inside a row its showIf hides, as the screen does", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const { options, apps: capability, userId } = await appsHome(cleanup, { slug: "tests-hidden-row", knex, records: botDirectoryOf(knex) });
  const person = { type: "person", id: String(userId), name: "Pat" };
  await capability.registry.createTable(person, { key: "notes", fields: [{ key: "name", type: "text", required: true }] }, options);
  await capability.apps.createApp(person, { name: "Notes" }, options);
  const definition = {
    home: "main",
    screens: { main: { data: { all: { from: "notes" } }, content: [
      { type: "list", rows: "=data.all", title: "=row.name", empty: "No notes." },
      { type: "row", showIf: "=size(data.all) > 0", content: [{ type: "button", label: "Carry on", do: [{ notify: "On" }] }] }
    ] } },
    tests: [{ name: "With no notes there's nothing to carry on", steps: [{ expect: { shows: ["No notes."], hides: ["Carry on"] } }] }]
  };
  assert.deepEqual((await capability.apps.saveDraft(person, "notes", definition, "Notes", options)).errors, []);
  const outcome = await capability.appTests.run({ options, userId, actor: person, via: { kind: "data" } }, { slug: "notes" });
  assert.equal(outcome.passed, true, JSON.stringify(outcome.results));
});

// A saved test names a row by what it shows (D-175): the row is looked for among all the query's rows, in the database,
// never only on its first page; and a row that isn't there is told with how many rows the query really has.
test("a tryout finds the row a test names past the query's first 100 rows, and says how many rows there are when it isn't there", async (context) => {
  const { capability, ctx, options } = await pantryHome(context, "tests-row-far", []);
  const { table } = await capability.gate.tableFor("items", options);
  const field = (key) => table.fields.find((entry) => entry.key === key).id;
  const items = Array.from({ length: 150 }, (_, index) => ({ [field("name")]: `Item ${String(index + 1).padStart(3, "0")}`, [field("got")]: "no" }));
  assert.deepEqual(await capability.gate.importRecords(ctx, "items", items), { imported: 150, errors: [] });

  const ticked = await capability.trial.tryScreen(ctx, { slug: "pantry", press: "(tick)", row: { name: " item 150 " } });
  assert.equal(ticked.pressed.ok, true, ticked.pressed.error);
  assert.deepEqual(ticked.pressed.saved.map(({ table: saved, action, changed }) => [saved, action, changed]), [["items", "update", { got: [false, true] }]]);
  const missing = await capability.trial.tryScreen(ctx, { slug: "pantry", press: "(tick)", row: { name: "Nope" } });
  assert.deepEqual(missing.pressed, {
    button: "(tick)",
    ok: false,
    error: 'No row with {"name":"Nope"} in all\'s rows (149, such as {"name":"Item 001"}, {"name":"Item 002"}, {"name":"Item 003"}, {"name":"Item 004"}, {"name":"Item 005"}).'
  });
});

// A row is named by its values, by field: one named by a value its rows don't have (a "name" on rows titled by their
// number) is told which values they have, from one of them, never only that its "name" is null (the invoicing eval's
// Builder tried a dozen titles before seeing it).
test("a row named by a value its rows don't have is told the values they have", async (context) => {
  const { capability, ctx, options } = await pantryHome(context, "tests-row-key", []);
  const { table } = await capability.gate.tableFor("items", options);
  const field = (key) => table.fields.find((entry) => entry.key === key).id;
  assert.deepEqual(await capability.gate.importRecords(ctx, "items", [{ [field("name")]: "Milk", [field("got")]: "no" }]), { imported: 1, errors: [] });

  const missing = await capability.trial.tryScreen(ctx, { slug: "pantry", press: "(tick)", row: { title: "Milk" } });
  assert.deepEqual(missing.pressed, {
    button: "(tick)",
    ok: false,
    error: 'No row with {"title":"Milk"} in all\'s rows (1, such as {"title":null}). Its rows have no value "title": name a row by values they have, such as {"name":"Milk","got":false}.'
  });
});

// One button whose words are a formula says a state once: a tryout presses it by the words it shows, as a test names it.
test("a tryout presses a button whose label is a formula by the words it shows", async (context) => {
  const { capability, ctx, save } = await pantryHome(context, "tests-formula-label", []);
  const toggle = { type: "button", label: '=state.done ? "Mark as not done" : "Mark as done"', do: [{ set: { state: "done", value: "=!state.done" } }, { notify: "Changed" }] };
  await save({ ...PANTRY, screens: { ...PANTRY.screens, done: { ...PANTRY.screens.done, state: { done: { type: "bool", default: false } }, content: [toggle] } } });

  const pressed = await capability.trial.tryScreen(ctx, { slug: "pantry", screen: "done", press: "Mark as done" });
  assert.deepEqual([pressed.pressed.ok, pressed.pressed.error], [true, undefined]);
});

// A test presses what a person can press (D-175): a button the screen keeps turned off (its `disabled`, its form not
// valid yet) is refused as the screen refuses it, so no test proves a path nobody can take.
test("a button the screen keeps turned off isn't pressed: its form not valid yet, or its own formula", async (context) => {
  const { capability, ctx, save } = await pantryHome(context, "tests-disabled", []);
  const list = PANTRY.screens.list;
  await save({
    ...PANTRY,
    screens: {
      ...PANTRY.screens,
      list: {
        ...list,
        state: { mode: { type: "string", default: "" } },
        content: [
          ...list.content,
          { type: "button", label: "New item", do: [{ openDialog: "add" }] },
          { type: "button", label: "Clear", disabled: '=state.mode != "edit"', do: [{ notify: "Cleared" }] },
          { type: "dialog", key: "add", title: "Add an item", content: [{ type: "form", table: "items", fields: ["name"], buttons: [{ type: "button", label: "Add item", disabled: "=!form.valid", do: [{ create: { table: "items", values: "=form.values" } }, { closeDialog: "add" }] }] }] }
        ]
      }
    }
  });
  const outcome = await capability.appTests.run(ctx, { slug: "pantry", tests: [
    { name: "Adding nothing", steps: [{ press: "Add item", values: {}, expect: { saved: [] } }] },
    { name: "Adding milk", steps: [{ press: "Add item", values: { name: "Milk" }, expect: { saved: [{ table: "items", action: "create", values: { name: "Milk" } }] } }] },
    { name: "Clearing outside edit", steps: [{ press: "Clear", expect: { notify: "Cleared" } }] },
    { name: "Clearing in edit", steps: [{ press: "Clear", state: { mode: "edit" }, expect: { notify: "Cleared" } }] }
  ] });
  const off = "This button is turned off on the screen right now, so it can't be pressed.";
  assert.deepEqual(outcome.results, [
    { name: "Adding nothing", ok: false, step: 1, why: `Test "Adding nothing", step 1: pressing "Add item" was refused: ${off}` },
    { name: "Adding milk", ok: true },
    { name: "Clearing outside edit", ok: false, step: 1, why: `Test "Clearing outside edit", step 1: pressing "Clear" was refused: ${off}` },
    { name: "Clearing in edit", ok: true }
  ]);
});

// A form's link is picked as a person picks it, by what its choice shows: a step names the record by the title of one
// the test started with, as `given` does, since a test never knows a record's id; a title none has fails in words.
test("a step's form picks a link by the title of a starting record, and a title none has fails in words", async (context) => {
  const { capability, ctx, person, options, save } = await pantryHome(context, "tests-link-picked", []);
  await capability.registry.createTable(person, { key: "aisles", fields: [{ key: "name", type: "text", required: true }] }, options);
  await capability.registry.createTable(person, { key: "stock", fields: [{ key: "name", type: "text", required: true }, { key: "aisle", type: "link", target: "aisles", required: true }] }, options);
  const list = PANTRY.screens.list;
  await save({
    ...PANTRY,
    screens: {
      ...PANTRY.screens,
      list: {
        ...list,
        content: [
          ...list.content,
          { type: "button", label: "Stock it", do: [{ openDialog: "stock" }] },
          { type: "dialog", key: "stock", title: "Stock an item", content: [{ type: "form", table: "stock", fields: ["name", "aisle"], buttons: [{ type: "button", label: "Put on the shelf", disabled: "=!form.valid", do: [{ create: { table: "stock", values: "=form.values" } }, { closeDialog: "stock" }] }] }] }
        ]
      }
    }
  });
  const given = [{ table: "aisles", values: { name: "Bakery" } }, { table: "aisles", values: { name: "Dairy" } }];
  const outcome = await capability.appTests.run(ctx, { slug: "pantry", tests: [
    { name: "Milk goes in Dairy", given, steps: [{ press: "Put on the shelf", values: { name: "Milk", aisle: "Dairy" }, expect: { saved: [{ table: "stock", action: "create", values: { name: "Milk", aisle: "Dairy" } }] } }] },
    { name: "Peas go in Frozen", given, steps: [{ press: "Put on the shelf", values: { name: "Peas", aisle: "Frozen" }, expect: { saved: [] } }] }
  ] });
  assert.deepEqual(outcome.results, [
    { name: "Milk goes in Dairy", ok: true },
    { name: "Peas go in Frozen", ok: false, step: 1, why: 'Test "Peas go in Frozen", step 1: no starting record of aisles is called "Frozen" for aisle to pick.' }
  ]);
});

// A removed field keeps its name among the table's fields, and a field added after it may take that name: a test's
// values name the live one, so a link that replaced a removed text field of the same name is still found by its title.
test("a link that took a removed field's name is named by title in starting records and expected saves", async (context) => {
  const { capability, ctx, person, options, save } = await pantryHome(context, "tests-link-renamed", []);
  await capability.registry.createTable(person, { key: "aisles", fields: [{ key: "name", type: "text", required: true }] }, options);
  const stock = await capability.registry.createTable(person, { key: "stock", fields: [{ key: "name", type: "text", required: true }, { key: "aisle", type: "text" }] }, options);
  await capability.apps.removeField(person, stock.fields.find((field) => field.key === "aisle").id, options);
  await capability.registry.addField(person, "stock", { key: "aisle", type: "link", target: "aisles" }, options);
  const list = PANTRY.screens.list;
  await save({
    ...PANTRY,
    screens: {
      ...PANTRY.screens,
      list: {
        ...list,
        content: [
          ...list.content,
          { type: "button", label: "Stock it", do: [{ openDialog: "stock" }] },
          { type: "dialog", key: "stock", title: "Stock an item", content: [{ type: "form", table: "stock", fields: ["name", "aisle"], buttons: [{ type: "button", label: "Put on the shelf", disabled: "=!form.valid", do: [{ create: { table: "stock", values: "=form.values" } }, { closeDialog: "stock" }] }] }] }
        ]
      }
    }
  });
  const given = [{ table: "aisles", values: { name: "Dairy" } }, { table: "stock", values: { name: "Butter", aisle: "Dairy" } }];
  const outcome = await capability.appTests.run(ctx, { slug: "pantry", tests: [
    { name: "Milk goes beside the butter", given, steps: [{ press: "Put on the shelf", values: { name: "Milk", aisle: "Dairy" }, expect: { saved: [{ table: "stock", action: "create", values: { name: "Milk", aisle: "Dairy" } }] } }] }
  ] });
  assert.deepEqual(outcome.results, [{ name: "Milk goes beside the butter", ok: true }]);
});

// A form's file or picture is chosen as a person chooses one (D-175, AppForm.vue): a step names the file, the form sees
// it filled by that name (a button waiting for one turns on), the record is made without it, and the attach the browser
// would make once the record exists is listed; it is never saved as an uploaded file, which only an upload makes.
test("a step's form chooses a picture by its name: the button waiting for one turns on, and the attach is listed, never saved", async (context) => {
  const { capability, ctx, person, options, save } = await pantryHome(context, "tests-picture-chosen", []);
  await capability.registry.createTable(person, { key: "snaps", fields: [{ key: "caption", type: "text", required: true }, { key: "picture", type: "image" }] }, options);
  const list = PANTRY.screens.list;
  await save({
    ...PANTRY,
    screens: {
      ...PANTRY.screens,
      list: {
        ...list,
        content: [
          ...list.content,
          { type: "button", label: "Snap", do: [{ openDialog: "snap" }] },
          { type: "dialog", key: "snap", title: "Add a snap", content: [{ type: "form", table: "snaps", fields: ["caption", "picture"], buttons: [{ type: "button", label: "Add my snap", disabled: '=!form.valid || form.picture == ""', do: [{ create: { table: "snaps", values: "=form.values" } }, { closeDialog: "snap" }] }] }] }
        ]
      }
    }
  });
  const outcome = await capability.appTests.run(ctx, { slug: "pantry", tests: [
    { name: "A snap with its picture", steps: [{ press: "Add my snap", values: { caption: "Shelf", picture: "shelf.png" }, expect: { saved: [{ table: "snaps", action: "create", values: { caption: "Shelf" } }] } }] },
    { name: "A snap with no picture", steps: [{ press: "Add my snap", values: { caption: "Shelf" }, expect: { saved: [] } }] },
    { name: "A picture saved as if uploaded", steps: [{ press: "Add my snap", values: { caption: "Shelf", picture: "shelf.png" }, expect: { saved: [{ table: "snaps", action: "create", values: { picture: "shelf.png" } }] } }] }
  ] });
  assert.deepEqual(outcome.results, [
    { name: "A snap with its picture", ok: true, wouldHave: ["attach shelf.png as its picture"] },
    { name: "A snap with no picture", ok: false, step: 1, why: 'Test "A snap with no picture", step 1: pressing "Add my snap" was refused: This button is turned off on the screen right now, so it can\'t be pressed.' },
    {
      name: "A picture saved as if uploaded",
      ok: false,
      step: 1,
      why: 'Test "A picture saved as if uploaded", step 1: expected a create in snaps with picture shelf.png; it saved a create in snaps (caption Shelf) instead.',
      wouldHave: ["attach shelf.png as its picture"]
    }
  ]);
});
