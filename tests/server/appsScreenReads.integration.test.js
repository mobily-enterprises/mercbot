import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { statementsDuring } from "../support/queryCount.mjs";

// What a screen's requests read of its app (the speed pass): a screen's query, button, move or link choices reads the
// app once, and of its version only what it answers, never its scripts and guide (code and prose, larger than its
// screens: 140 KB of Shopping's 185); the Data tab reads every app's versions' definitions alone; an app's tests read
// the draft and its functions once for the whole run, not once a step or a query.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

// The statements reading `table` first (a rule's read of app_scripts names apps only in a subquery).
const reads = (statements, table) => statements.filter(({ sql }) => /\bfrom "(\w+)"/u.exec(sql)?.[1] === table);
// A version read that takes every column, or names its scripts or guide.
const wholeVersion = ({ sql }) => /"app_versions"\.\*|select \* from "app_versions"|"scripts"|"guide"/u.test(sql);

/** A home with Takings installed from its template and published, as its owner, and the owner's browser. */
async function takingsHome(context, slug) {
  const home = await appsHome(context, { slug });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app, errors } = await home.apps.installTemplate(ctx, "takings", {});
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  return { ...home, ctx, app, owner, base: `/api/w/${home.workspace.slug}` };
}

test("a screen's query reads its app once, and of its version only what the screen runs on", async (context) => {
  const home = await takingsHome(context, "screen-reads-query");
  const loaded = await home.apps.apps.get(home.app.slug, { botNames: false, running: true }, home.options);
  const screen = loaded.definition.home;
  const [query] = Object.keys(loaded.definition.screens[screen].data);
  let answer;
  const statements = await statementsDuring(home.knex, async () => {
    answer = await home.owner("POST", `${home.base}/apps/${home.app.slug}/query`, { version: "live", screen, query, state: {}, params: {} });
  }, /./u);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(reads(statements, "apps").length, 1, "the app is read once");
  assert.equal(reads(statements, "app_versions").length, 1, "its version is read once");
  assert.deepEqual(reads(statements, "app_versions").filter(wholeVersion), [], "its version's scripts and guide aren't read");
  const missing = await home.owner("POST", `${home.base}/apps/no-such-app/query`, { version: "live", screen, query });
  assert.deepEqual([missing.status, missing.body.code], [404, "apps_app_not_found"], "an app the home hasn't is still not found");
});

test("opening an app reads it once, and of its version only what the screen runs on", async (context) => {
  const home = await takingsHome(context, "screen-reads-open");
  let answer;
  const statements = await statementsDuring(home.knex, async () => {
    answer = await home.owner("GET", `${home.base}/apps/${home.app.slug}`);
  }, /./u);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(reads(statements, "apps").length, 1, "the app is read once");
  assert.deepEqual(reads(statements, "app_versions").filter(wholeVersion), [], "its version's scripts and guide aren't read");
});

test("the Data tab reads the apps' versions' definitions alone", async (context) => {
  const home = await takingsHome(context, "screen-reads-data");
  let answer;
  const statements = await statementsDuring(home.knex, async () => {
    answer = await home.owner("GET", `${home.base}/app-data/tables`);
  }, /./u);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(reads(statements, "app_versions").length, 1, "every app's versions in one read");
  assert.deepEqual(reads(statements, "app_versions").filter(wholeVersion), [], "no version's scripts and guide are read");
  assert.ok(answer.body.tables.some((table) => table.usedBy.some((app) => app.slug === home.app.slug)), "the tables still say which apps use them");
});

test("an app's tests read its draft and the draft's functions once for the whole run", async (context) => {
  const home = await takingsHome(context, "screen-reads-tests");
  const { apps, appTests } = home.apps;
  await apps.saveDraft(home.ctx.actor, home.app.slug, (await apps.get(home.app.slug, {}, home.options)).definition, "again", home.options, { fromTemplate: true });
  let outcome;
  const statements = await statementsDuring(home.knex, async () => {
    outcome = await appTests.run(home.ctx, { slug: home.app.slug });
  }, /./u);
  assert.deepEqual([outcome.passed, outcome.line], [true, "Tests: 2 of 2 pass"], JSON.stringify(outcome.results));
  assert.equal(reads(statements, "apps").length, 1, "the app is read once, not once a step");
  assert.equal(reads(statements, "app_versions").length, 1, "its draft is read once, not once a step");
  const functions = reads(statements, "app_scripts").filter(({ bindings }) => bindings.includes("function"));
  assert.equal(functions.length, 1, "the draft's functions are read once, not once a query");
});

test("an app's bot's turn reads its version's guide and definition, never its scripts", async (context) => {
  const home = await takingsHome(context, "screen-reads-turn");
  const appId = (await home.apps.apps.find(home.app.slug, home.options)).id;
  let told;
  const statements = await statementsDuring(home.knex, async () => {
    told = await home.apps.appBots.forTurn(appId, home.options);
  }, /./u);
  assert.ok(told.guide.length > 0, "its guide, written as it was published");
  assert.equal(reads(statements, "app_versions").length, 1, "its version is read once");
  assert.deepEqual(reads(statements, "app_versions").filter(({ sql }) => /"scripts"|"app_versions"\.\*/u.test(sql)), [], "its scripts aren't read");
});

test("the Apps list reads the home's app settings once, for its starter apps and its Builder", async (context) => {
  const home = await takingsHome(context, "screen-reads-list");
  assert.equal((await home.owner("GET", `${home.base}/apps`)).status, 200, "its first open, which adds its starter apps");
  let answer;
  const statements = await statementsDuring(home.knex, async () => {
    answer = await home.owner("GET", `${home.base}/apps`);
  }, /./u);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(reads(statements, "app_settings").length, 1, "the settings row is read once");
  assert.ok(answer.body.apps.some((app) => app.slug === home.app.slug), "the list still holds the home's apps");
});
