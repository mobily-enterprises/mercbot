import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";

// The Builder reads its guide in the reply that builds (D-190): these replies have.
const READ_GUIDE = new Set(["Building apps"]);

// The Builder's two test tools (D-175): app_test_save runs a tryout as a test first and keeps it in the draft only when
// it passes; app_test_run replays one or all; every app_save_draft answers the tests too. Only the Builder has them.

const PANTRY = {
  home: "list",
  screens: {
    list: {
      content: [
        { type: "input", label: "Add", icon: "add", onEnter: [{ create: { table: "items", values: { name: "=input.value" } } }, { notify: '="Added " + input.value' }] },
        // A table's records are shown with a records piece (D-177).
        { type: "records", kind: "list", from: "items", sort: "name", title: "=row.name", open: false, add: false, empty: "Nothing to get." }
      ]
    }
  }
};
const ADD = { name: "Typing milk adds it", steps: [{ press: "Add (Enter)", typed: "milk", expect: { saved: [{ table: "items", action: "create", values: { name: "milk" } }], notify: "Added milk" } }], expect: { shows: ["milk"] } };

test("the Builder's test tools", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const { apps, userId, workspaceId: homeId, options: call } = await appsHome(cleanup, { slug: "apps-test-tools", knex, records });
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: homeId, name: "Tess", color: "#1E86FC" }).returning("id");
  const botId = bot.id;
  cleanup.after(() => knex("bots").where({ id: botId }).del());
  const { directory } = records;
  const chat = await seedChat(knex, { homeId, people: [userId], bots: [botId] });
  const chatBotId = chat.chatBotIds.get(String(botId));
  const turn = (isBuilder, attempted = []) => buildAppTools({ apps, directory, call, botId, conversationId: isBuilder ? null : chat.id, chatBotId, userId: isBuilder ? null : userId, isBuilder, skillsRead: READ_GUIDE, after: [], attempted, via: null, postLead: async () => {}, attempt: async () => ({ status: "waiting_for_approval" }) });
  const run = (tool, input) => tool.execute(input, {});

  const plain = turn(false);
  const builder = turn(true);
  await context.test("only the Builder has the test tools", async () => {
    assert.deepEqual(["appTestSave", "appTestRun"].map((name) => name in plain), [false, false], "only the Builder has them");
    assert.deepEqual(["appTestSave", "appTestRun"].map((name) => name in builder), [true, true]);
  });

  assert.equal((await run(builder.tableCreate, { key: "items", fields: [{ key: "name", type: "text", required: true }] })).status, "created");
  assert.equal((await run(builder.appCreate, { name: "Pantry" })).slug, "pantry");
  await context.test("app_test_save needs a draft first", async () => {
    assert.match((await run(builder.appTestSave, { slug: "pantry", name: "Typing milk adds it", steps: ADD.steps, expect: ADD.expect })).error, /no draft yet: save a draft first, then keep a tryout as a test\./u);
  });
  await context.test("a draft with no tests says nothing of them, and app_test_run says there are none", async () => {
    const first = await run(builder.appSaveDraft, { slug: "pantry", definition: PANTRY, summary: "First list" });
    assert.equal(first.status, "draft saved");
    assert.equal(first.tests, undefined, "no tests, no line");
    assert.deepEqual(await run(builder.appTestRun, { slug: "pantry" }), { status: "no tests", note: "This app has no tests yet: after a tryout with app_try works, keep it with app_test_save." });
  });

  await context.test("a tryout that fails, or isn't a sound test, isn't kept", async () => {
    // A tryout that doesn't hold isn't kept, and the draft is as it was.
    const wrong = await run(builder.appTestSave, { slug: "pantry", name: "Typing bread", steps: [{ press: "Add (Enter)", typed: "milk", expect: { saved: [{ table: "items", action: "create", values: { name: "bread" } }] } }] });
    assert.deepEqual([wrong.status, wrong.failure], ["not saved: the test fails", 'Test "Typing bread", step 1: expected a create in items with name bread; it saved a create in items (name milk) instead.']);
    assert.equal((await apps.apps.get("pantry", { version: "draft" }, call)).definition.tests, undefined);
    // One that isn't a sound test is refused in the save check's words.
    const unsound = await run(builder.appTestSave, { slug: "pantry", name: "Typing milk", steps: [{ press: "Remove", expect: { notify: "x" } }] });
    assert.deepEqual([unsound.status, unsound.errors], ["not saved", [{ path: "tests[0].steps[0].press", message: 'no button "Remove" on the screen list. Buttons: "Add (Enter)". If a button was renamed, change the test\'s press to match.' }]]);
    assert.deepEqual((await run(builder.appTestSave, { slug: "pantry", name: "Checks nothing", steps: [{ press: "Add (Enter)", typed: "milk" }] })).errors.map((error) => error.message), ['"Checks nothing" checks nothing: give a step an expect, or the test one, saying what was saved or what the screen shows.']);
  });

  await context.test("a passing tryout is kept in the draft by names, one of the same name replaced, another added", async () => {
    const saved = await run(builder.appTestSave, { slug: "pantry", name: ADD.name, steps: ADD.steps, expect: ADD.expect });
    assert.deepEqual([saved.status, saved.test, saved.tests], ["test saved", "Typing milk adds it", 1]);
    assert.deepEqual((await apps.apps.get("pantry", { version: "draft" }, call)).definition.tests, [ADD], "it is in the draft, by table and field names");
    assert.equal((await apps.apps.get("pantry", { version: "draft" }, call)).version.summary, "First list",
      "keeping a test leaves the draft's summary of its change, which its card and its version show, never the test's name");
    // A test with the name of one the draft has takes its place; a second is added.
    const again = await run(builder.appTestSave, { slug: "pantry", name: "typing MILK adds it", steps: ADD.steps, expect: { shows: ["milk"], hides: ["bread"] } });
    assert.deepEqual([again.status, again.tests], ["test replaced", 1]);
    await run(builder.appTestSave, { slug: "pantry", name: "A second", steps: ADD.steps, expect: { hides: ["bread"] }, given: [{ table: "items", values: { name: "Eggs" } }] });
    assert.deepEqual((await apps.apps.get("pantry", { version: "draft" }, call)).definition.tests.map((entry) => entry.name), ["typing MILK adds it", "A second"]);
  });

  await context.test("app_test_run runs them all, or one by name, and says when one isn't there", async () => {
    // app_test_run: all, one by name, one that isn't there.
    const all = await run(builder.appTestRun, { slug: "pantry" });
    assert.deepEqual([all.status, all.line, all.results], ["all pass", "Tests: 2 of 2 pass", [{ name: "typing MILK adds it", ok: true }, { name: "A second", ok: true }]]);
    assert.deepEqual((await run(builder.appTestRun, { slug: "pantry", name: "a second" })).results, [{ name: "A second", ok: true }]);
    assert.match((await run(builder.appTestRun, { slug: "pantry", name: "Nope" })).error, /This app has no test "Nope". Its tests: "typing MILK adds it", "A second"\./u);
  });

  await context.test("saving the draft again answers its tests, and keeps them when the definition has none", async () => {
    // Saving the draft again: the tests come back with it; a definition sent without `tests` keeps the draft's own.
    const resaved = await run(builder.appSaveDraft, { slug: "pantry", definition: PANTRY, summary: "Same again" });
    assert.deepEqual(resaved.tests, { line: "Tests: 2 of 2 pass", results: [{ name: "typing MILK adds it", ok: true }, { name: "A second", ok: true }] });
    assert.equal((await apps.apps.get("pantry", { version: "draft" }, call)).definition.tests.length, 2);
  });
  const renamed = structuredClone(PANTRY);
  renamed.screens.list.content[0].onEnter[1] = { notify: '="Put " + input.value' };
  await context.test("a change that breaks a test is saved, saying which one fails and what to do", async () => {
    // A change that breaks one: the save says which, in words, and what to do.
    const broken = await run(builder.appSaveDraft, { slug: "pantry", definition: renamed, summary: "Said it differently" });
    assert.equal(broken.status, "draft saved");
    assert.equal(broken.tests.line, "Tests: 0 of 2 pass");
    assert.equal(broken.tests.failure, 'Test "typing MILK adds it", step 1: expected the notice "Added milk"; it said "Put milk".');
    assert.equal(broken.note, "A test fails: fix the app, or the test with app_test_save, and save again; the person can't publish while one fails. " +
      "Now try it with app_try: each screen, and every button or form that saves, with realistic values, then check the record shows where it should. " +
      "Fix what fails and save again. Once a tryout works, keep it as a test with app_test_save. Then tell the person in one or two lines what you tried " +
      "and that it worked, and remind them to press Publish on the draft card to start using it.");
  });
  await context.test("a renamed button leaves a test with nothing to press, and the save check refuses it", async () => {
    // A renamed button leaves a test with nothing to press, and the save check says so, with the buttons there are.
    const relabelled = structuredClone(PANTRY);
    relabelled.screens.list.content[0].label = "Put on the list";
    const refused = await run(builder.appSaveDraft, { slug: "pantry", definition: relabelled, summary: "Renamed the box" });
    assert.equal(refused.status, "not saved");
    assert.equal(refused.errors[0].message, 'no button "Add (Enter)" on the screen list. Buttons: "Put on the list (Enter)". If a button was renamed, change the test\'s press to match.');
  });
  await context.test("tests: [] clears them", async () => {
    // "tests": [] clears them.
    const cleared = await run(builder.appSaveDraft, { slug: "pantry", definition: { ...renamed, tests: [] }, summary: "No tests" });
    assert.equal(cleared.tests, undefined);
    assert.deepEqual((await apps.apps.get("pantry", { version: "draft" }, call)).definition.tests, []);
  });
  await context.test("every call of a changing tool is noted for the reply check, refused ones too", async () => {
    const attempted = [];
    const noting = turn(true, attempted);
    const refused = await run(noting.appTestSave, { slug: "pantry", name: "Typing milk", steps: [{ press: "Remove", expect: { notify: "x" } }] });
    assert.equal(refused.status, "not saved");
    assert.equal((await run(noting.tableCreate, { key: "notes", fields: [{ key: "text", type: "text" }] })).status, "created");
    assert.deepEqual(attempted, ["app_test_save", "table_create"]);
  });

  // An app saved before every screen below the top level had to name its parent (D-211): keeping a test and running
  // them change no screen's place, so the parent the app never had doesn't stop either.
  await context.test("on an app saved before its inner screens named their parents, a test is kept and they run", async () => {
    const old = structuredClone(PANTRY);
    old.screens.list.content.push({ type: "button", label: "About", do: [{ go: { screen: "about" } }] });
    old.screens.about = { parent: "list", content: [{ type: "text", value: "What we keep in the pantry." }] };
    assert.equal((await run(builder.appCreate, { name: "Old pantry" })).slug, "old-pantry");
    assert.equal((await run(builder.appSaveDraft, { slug: "old-pantry", definition: old, summary: "Before D-211" })).status, "draft saved");
    const { app } = await apps.apps.get("old-pantry", { version: "draft" }, call);
    await knex("app_versions").where({ app_id: app.id }).update({ definition: knex.raw("definition #- '{screens,about,parent}'") });
    const kept = await run(builder.appTestSave, { slug: "old-pantry", name: ADD.name, steps: ADD.steps, expect: ADD.expect });
    assert.deepEqual([kept.status, kept.errors], ["test saved", undefined]);
    const ran = await run(builder.appTestRun, { slug: "old-pantry" });
    assert.deepEqual([ran.status, ran.line], ["all pass", "Tests: 1 of 1 pass"]);
    assert.equal((await apps.apps.get("old-pantry", { version: "draft" }, call)).definition.screens.about.parent, undefined);
  });

  // The apps whose drafts a chat saved, as its turn's state note reads them (botTurns.js draftedAppsLine): a draft
  // published since is live, with none waiting.
  await context.test("findApps answers each app by slug as it is now: its live version and whether a draft waits", async () => {
    const state = async () => (await apps.apps.findApps(["pantry", "old-pantry", "never-made"], call))
      .map(({ slug, liveVersion, draftVersionId }) => [slug, liveVersion, Boolean(draftVersionId)])
      .sort(([a], [b]) => a.localeCompare(b));
    assert.deepEqual(await state(), [["old-pantry", null, true], ["pantry", null, true]]);
    await apps.apps.publish({ type: "user", id: String(userId) }, "pantry", {}, call);
    assert.deepEqual(await state(), [["old-pantry", null, true], ["pantry", 1, false]]);
  });
});

// A records piece's own buttons (its Add, its dialog's form) are the ones its screen runs with (library.js expandApp):
// app_test_save checks a test's presses on the screen as it runs, as the save check and the run do.
test("app_test_save presses a records piece's own Add and its dialog's button", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const { apps, userId, workspaceId: homeId, options: call } = await appsHome(cleanup, { slug: "apps-test-tools-piece", knex, records });
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: homeId, name: "Tess", color: "#1E86FC" }).returning("id");
  cleanup.after(() => knex("bots").where({ id: bot.id }).del());
  const builder = buildAppTools({ apps, directory: records.directory, call, botId: bot.id, conversationId: null, chatBotId: null, userId: null, isBuilder: true, skillsRead: READ_GUIDE, after: [], attempted: [], via: null, postLead: async () => {}, attempt: async () => ({ status: "waiting_for_approval" }) });
  const run = (tool, input) => tool.execute(input, {});
  const shelf = { home: "list", screens: { list: { content: [{ type: "records", kind: "list", from: "items", name: "item", sort: "name", title: "=row.name", open: false, empty: "No items yet." }] } } };
  assert.equal((await run(builder.tableCreate, { key: "items", fields: [{ key: "name", type: "text", required: true }] })).status, "created");
  assert.equal((await run(builder.appCreate, { name: "Shelf" })).slug, "shelf");
  const made = await run(builder.appSaveDraft, { slug: "shelf", definition: shelf, summary: "A shelf" });
  assert.deepEqual([made.status, made.errors], ["draft saved", undefined]);

  const steps = [{ press: "Add an item" }, { press: "Add", values: { name: "Jam" }, expect: { saved: [{ table: "items", action: "create", values: { name: "Jam" } }] } }];
  const kept = await run(builder.appTestSave, { slug: "shelf", name: "Adding jam keeps it", steps, expect: { shows: ["Jam"] } });
  assert.deepEqual([kept.status, kept.errors, kept.failure], ["test saved", undefined, undefined]);
});
