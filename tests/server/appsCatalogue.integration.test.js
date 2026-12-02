import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asCopyRunner, createAppCatalogue, repositoryOf } from "../../packages/apps/src/server/appCatalogue.js";
import { BUNDLED_TEMPLATES, templateSummaries, useTemplates } from "../../packages/apps/src/server/templates.js";

// BotApps from their own repository (D-216): a commit whose apps all pass goes live, and every reader of the ready-made
// apps sees it without a redeploy; one with a failing app is refused and the last good stays; an unchanged commit does
// nothing; an unreachable repository keeps the live catalogue. GitHub is a stand-in here.

const REPOSITORY = "https://github.com/example/botapps";
const bundled = (key) => structuredClone(BUNDLED_TEMPLATES.find((template) => template.key === key));
const sha = (n) => String(n).repeat(40).slice(0, 40);

/** A stand-in for GitHub serving `commits` ({ sha: { file: app } }) with `head` as the ref's newest. */
function github(state) {
  return async (url) => {
    const answer = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    if (state.down) return answer(503, { message: "unavailable" });
    let match = /\/commits\/main$/u.exec(url);
    if (match) return answer(200, { sha: state.head });
    match = /\/git\/trees\/([0-9a-f]{40})\?recursive=1$/u.exec(url);
    if (match) return answer(200, { tree: Object.keys(state.commits[match[1]]).map((file) => ({ type: "blob", path: `templates/${file}`, size: 100 })) });
    match = /raw\.githubusercontent\.com\/example\/botapps\/([0-9a-f]{40})\/templates\/(.+)$/u.exec(url);
    if (match) return answer(200, JSON.stringify(state.commits[match[1]][match[2]]));
    return answer(404, { message: "not found" });
  };
}

test("a repository's checked commit becomes the ready-made apps, a failing one is refused, and the last good stays", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-catalogue" });
  cleanup.after(async () => {
    useTemplates(null);
    await home.knex("app_catalogues").where({ repository: REPOSITORY }).del();
  });
  const renamed = { ...bundled("todos"), name: "To-dos, from the repository" };
  const state = { head: sha(1), commits: { [sha(1)]: { "todos.json": renamed, "contacts.json": bundled("contacts") } } };
  const config = { appsCatalogue: { repository: REPOSITORY } };
  const catalogue = createAppCatalogue({ resources: home.handles, systemContext: () => home.systemContext, config, fetch: github(state) });
  cleanup.after(() => catalogue.close());
  const names = () => templateSummaries().map((template) => template.name).sort();

  assert.deepEqual(await createAppCatalogue({ resources: home.handles, systemContext: () => home.systemContext, config: {}, fetch: github(state) }).refresh(), { state: "bundled" });
  assert.equal(templateSummaries().length, BUNDLED_TEMPLATES.length, "with no repository, the bundled apps");

  assert.deepEqual(await catalogue.refresh(), { state: "live", commit: sha(1) });
  assert.deepEqual(names(), ["Contacts", "To-dos, from the repository"], "the commit's apps, without a redeploy");
  assert.deepEqual(await catalogue.refresh(), { state: "same", commit: sha(1) }, "an unchanged commit does nothing");

  // A commit with an app whose screen names a table it doesn't have: refused, saying why, and the live one stays.
  const broken = bundled("contacts");
  broken.definition.screens[broken.definition.home].content = [{ type: "table", rows: "=data.nothing", columns: [] }];
  state.head = sha(2);
  state.commits[sha(2)] = { "todos.json": bundled("todos"), "contacts.json": broken };
  const refused = await catalogue.refresh();
  assert.equal(refused.state, "refused");
  assert.ok(refused.problems.some((problem) => problem.startsWith("contacts: ")), refused.problems.join("\n"));
  assert.deepEqual(names(), ["Contacts", "To-dos, from the repository"], "the last good catalogue stays");
  assert.deepEqual((await catalogue.refresh()).state, "refused", "and the same commit isn't checked again");

  // A failing test in an app's script refuses it too.
  const failing = bundled("study");
  failing.scripts[0].tests[0].expect = "something else";
  state.head = sha(3);
  state.commits[sha(3)] = { "study.json": failing };
  assert.match((await catalogue.refresh()).problems.join("\n"), /study: script .+'s test ".+" failed/u);

  state.down = true;
  assert.equal((await catalogue.refresh()).state, "unreachable");
  assert.deepEqual(names(), ["Contacts", "To-dos, from the repository"]);
  assert.deepEqual(await catalogue.status(), { repository: REPOSITORY, commit: sha(1), apps: 2, bundled: false });
});

test("a repository is named by its GitHub address, and nothing else", () => {
  assert.equal(repositoryOf({}), null);
  assert.deepEqual(repositoryOf({ appsCatalogue: { repository: "https://github.com/example/botapps.git" } }), { owner: "example", name: "botapps", address: REPOSITORY, ref: "main" });
  assert.throws(() => repositoryOf({ appsCatalogue: { repository: "https://evil.example/botapps" } }), /a GitHub repository's address/u);
  assert.throws(() => repositoryOf({ appsCatalogue: { repository: "https://github.com/../../x" } }), /a GitHub repository's address/u);
});

test("only whoever runs the copy sees or refreshes the catalogue: anyone else, or a copy that names no runners, is refused", async () => {
  const ctx = { actor: { id: "7" }, options: {} };
  const runners = (yes) => ({ runsThisCopy: async (userId) => yes && userId === "7" });
  await assert.rejects(asCopyRunner(null, ctx), (error) => error.statusCode === 403 && error.code === "apps_catalogue_runners_only");
  await assert.rejects(asCopyRunner(runners(false), ctx), (error) => error.statusCode === 403);
  await assert.doesNotReject(asCopyRunner(runners(true), ctx));
});

test("the loop's turn never waits for a refresh, and starts one at a time", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-catalogue-tick" });
  cleanup.after(() => useTemplates(null));
  let reads = 0;
  let release = null;
  const slow = async () => {
    reads += 1;
    await new Promise((resolve) => { release = resolve; });
    return new Response(JSON.stringify({ message: "unavailable" }), { status: 503 });
  };
  const catalogue = createAppCatalogue({ resources: home.handles, systemContext: () => home.systemContext, config: { appsCatalogue: { repository: REPOSITORY } }, fetch: slow });
  cleanup.after(() => catalogue.close());
  const at = Date.now();
  await catalogue.tick(at);
  await catalogue.tick(at + 11 * 60_000);
  assert.equal(reads, 1, "the first refresh still running, the next turn starts none");
  release();
});
