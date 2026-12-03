import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asCopyRunner, createAppCatalogue, repositoryOf } from "../../packages/apps/src/server/appCatalogue.js";
import { BUNDLED_TEMPLATES, templateSummaries, useTemplates } from "../../packages/apps/src/server/templates.js";

// BotApps from their own repository (D-216): a commit whose apps all pass goes live, and every reader of the ready-made
// apps sees it without a redeploy; one with a problem is refused, recorded with its problems and not read again, and
// the last good stays; an unchanged commit does nothing; an unreachable repository changes nothing. GitHub is a
// stand-in here, and each test names a repository of its own.

const bundled = (key) => structuredClone(BUNDLED_TEMPLATES.find((template) => template.key === key));
const sha = (n) => String(n).repeat(40).slice(0, 40);
const names = () => templateSummaries().map((template) => template.name).sort();

/**
 * A stand-in for GitHub serving `state.commits` ({ sha: { file: app or its text } }) of `state.repo` with `state.head`
 * as main's newest, or 503 while `state.down`; every URL it is asked for is kept in `state.asked`.
 */
function github(state) {
  return async (url) => {
    state.asked.push(url);
    const answer = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    if (state.down) return answer(503, { message: "unavailable" });
    const repo = `example/${state.repo}`;
    if (url === `https://api.github.com/repos/${repo}/commits/main`) return answer(200, { sha: state.head });
    let match = new RegExp(`^https://api\\.github\\.com/repos/${repo}/git/trees/([0-9a-f]{40})\\?recursive=1$`, "u").exec(url);
    if (match) {
      const files = Object.keys(state.commits[match[1]]);
      return answer(200, { tree: files.map((file) => ({ type: "blob", path: `templates/${file}`, size: state.sizes?.[file] ?? 100 })) });
    }
    match = new RegExp(`^https://raw\\.githubusercontent\\.com/${repo}/([0-9a-f]{40})/templates/(.+)$`, "u").exec(url);
    if (match) {
      const app = state.commits[match[1]][match[2]];
      return answer(200, typeof app === "string" ? app : JSON.stringify(app));
    }
    return answer(404, { message: "not found" });
  };
}

// The catalogue's table is the copy's, not a home's: the tests share one home for its handles, and each its own
// repository, its rows and the apps it put in place taken away after it.
let home;
const homeCleanup = [];
before(async () => {
  home = await appsHome({ after: (work) => homeCleanup.push(work) }, { slug: "apps-catalogue" });
});
after(async () => {
  while (homeCleanup.length) await homeCleanup.pop()();
});

/** A catalogue of `repo` with GitHub's stand-in at `head`, cleaned up after the test. */
function catalogueOf(context, repo, commits, head = sha(1)) {
  const cleanup = cleanupStack(context);
  const state = { repo, head, commits, asked: [], down: false };
  const config = { appsCatalogue: { repository: `https://github.com/example/${repo}` } };
  const make = () => createAppCatalogue({ resources: home.handles, systemContext: () => home.systemContext, config, fetch: github(state) });
  const catalogue = make();
  cleanup.after(async () => {
    useTemplates(null);
    await home.knex("app_catalogues").where({ repository: config.appsCatalogue.repository }).del();
  });
  cleanup.after(() => catalogue.close());
  return { catalogue, state, make, cleanup };
}

test("with no repository, the bundled apps are the catalogue", async () => {
  const catalogue = createAppCatalogue({ resources: home.handles, systemContext: () => home.systemContext, config: {}, fetch: github({ asked: [] }) });
  assert.deepEqual(await catalogue.refresh(), { state: "bundled" });
  assert.equal(templateSummaries().length, BUNDLED_TEMPLATES.length);
  assert.deepEqual(await catalogue.status(), { repository: null, commit: null, apps: BUNDLED_TEMPLATES.length, bundled: true });
});

test("a commit whose apps all pass becomes the ready-made apps, without a redeploy", async (context) => {
  const renamed = { ...bundled("todos"), name: "To-dos, from the repository" };
  const { catalogue } = catalogueOf(context, "live", { [sha(1)]: { "todos.json": renamed, "contacts.json": bundled("contacts") } });
  assert.deepEqual(await catalogue.refresh(), { state: "live", commit: sha(1) });
  assert.deepEqual(names(), ["Contacts", "To-dos, from the repository"]);
  assert.deepEqual(await catalogue.status(), { repository: "https://github.com/example/live", commit: sha(1), apps: 2, bundled: false });
});

test("an unchanged commit does nothing, reading only which commit is newest", async (context) => {
  const { catalogue, state } = catalogueOf(context, "same", { [sha(1)]: { "contacts.json": bundled("contacts") } });
  await catalogue.refresh();
  state.asked.length = 0;
  assert.deepEqual(await catalogue.refresh(), { state: "same", commit: sha(1) });
  assert.deepEqual(state.asked, ["https://api.github.com/repos/example/same/commits/main"]);
});

test("a commit with an app its save check refuses is refused, saying why, and the last good stays", async (context) => {
  const broken = bundled("contacts");
  broken.definition.screens[broken.definition.home].title = 5;
  const { catalogue, state } = catalogueOf(context, "refused", { [sha(1)]: { "contacts.json": bundled("contacts") }, [sha(2)]: { "contacts.json": broken } });
  await catalogue.refresh();
  state.head = sha(2);
  assert.deepEqual(await catalogue.refresh(), {
    state: "refused",
    commit: sha(2),
    problems: ['contacts: screens.people.title: is the screen\'s title in its top bar: words (at most 80 characters), or a formula such as "=data.item.name".']
  });
  assert.deepEqual(names(), ["Contacts"]);
  assert.deepEqual(await catalogue.status(), { repository: "https://github.com/example/refused", commit: sha(1), apps: 1, bundled: false });
});

test("a refused commit is recorded with its problems and never read again", async (context) => {
  const failing = bundled("budget");
  failing.scripts[0].tests[0].expect = "something else";
  const { catalogue, state } = catalogueOf(context, "again", { [sha(3)]: { "budget.json": failing } }, sha(3));
  const first = await catalogue.refresh();
  assert.deepEqual(first, { state: "refused", commit: sha(3), problems: ['budget: script month_categories\'s test "each spending category, income and last year left out" failed'] });
  const rows = await home.knex("app_catalogues").where({ repository: "https://github.com/example/again" }).select("commit_sha", "state", "problems");
  assert.deepEqual(rows, [{ commit_sha: sha(3), state: "refused", problems: first.problems }]);
  state.asked.length = 0;
  assert.deepEqual(await catalogue.refresh(), first);
  assert.deepEqual(state.asked, ["https://api.github.com/repos/example/again/commits/main"]);
});

test("a commit whose app isn't JSON is refused and recorded, not taken for an unreachable repository", async (context) => {
  const { catalogue, state } = catalogueOf(context, "notjson", { [sha(4)]: { "todos.json": "{ not json" } }, sha(4));
  const expected = { state: "refused", commit: sha(4), problems: ["templates/todos.json isn't JSON"] };
  assert.deepEqual(await catalogue.refresh(), expected);
  state.asked.length = 0;
  assert.deepEqual(await catalogue.refresh(), expected);
  assert.deepEqual(state.asked, ["https://api.github.com/repos/example/notjson/commits/main"], "and not read again");
});

test("a commit with an app file over 512 KB is refused before it is read", async (context) => {
  const { catalogue, state } = catalogueOf(context, "large", { [sha(5)]: { "todos.json": bundled("todos") } }, sha(5));
  state.sizes = { "todos.json": 512 * 1024 + 1 };
  assert.deepEqual(await catalogue.refresh(), { state: "refused", commit: sha(5), problems: ["templates/todos.json is larger than 512 KB"] });
  assert.ok(!state.asked.some((url) => url.startsWith("https://raw.githubusercontent.com/")), "no app file was read");
});

test("a commit with more than 200 apps is refused before any is read", async (context) => {
  const many = Object.fromEntries(Array.from({ length: 201 }, (_, n) => [`app_${n}.json`, {}]));
  const { catalogue, state } = catalogueOf(context, "many", { [sha(6)]: many }, sha(6));
  assert.deepEqual(await catalogue.refresh(), { state: "refused", commit: sha(6), problems: ["the repository holds 201 apps, more than 200"] });
  assert.ok(!state.asked.some((url) => url.startsWith("https://raw.githubusercontent.com/")), "no app file was read");
});

test("an unreachable repository changes nothing, and says why", async (context) => {
  const { catalogue, state } = catalogueOf(context, "down", { [sha(1)]: { "contacts.json": bundled("contacts") } });
  await catalogue.refresh();
  state.down = true;
  assert.deepEqual(await catalogue.refresh(), { state: "unreachable", commit: "", problems: ["GitHub answered 503 for https://api.github.com/repos/example/down/commits/main"] });
  assert.deepEqual(names(), ["Contacts"]);
  assert.equal((await home.knex("app_catalogues").where({ repository: "https://github.com/example/down" }).count({ rows: "*" }))[0].rows, "1");
});

// Every web server refreshes the catalogue (D-15): two that check the same new commit at once both answer it live, and
// one row is live.
test("two servers taking the same new commit at once both answer it live, and one catalogue is live", async (context) => {
  const { catalogue, make, cleanup } = catalogueOf(context, "race", { [sha(7)]: { "contacts.json": bundled("contacts") } }, sha(7));
  const other = make();
  cleanup.after(() => other.close());
  assert.deepEqual(await Promise.all([catalogue.refresh(), other.refresh()]), [{ state: "live", commit: sha(7) }, { state: "live", commit: sha(7) }]);
  const rows = await home.knex("app_catalogues").where({ repository: "https://github.com/example/race" }).select("state");
  assert.deepEqual(rows, [{ state: "live" }]);
});

test("a repository is named by its GitHub address, and nothing else", () => {
  assert.equal(repositoryOf({}), null);
  assert.deepEqual(repositoryOf({ appsCatalogue: { repository: "https://github.com/example/botapps.git" } }), { owner: "example", name: "botapps", address: "https://github.com/example/botapps", ref: "main" });
  assert.deepEqual(repositoryOf({ appsCatalogue: { repository: "https://github.com/example/botapps/", ref: "v2" } }).ref, "v2");
  assert.throws(() => repositoryOf({ appsCatalogue: { repository: "https://evil.example/botapps" } }), {
    message: 'appsCatalogue.repository is a GitHub repository\'s address, such as https://github.com/<owner>/<repo>: "https://evil.example/botapps" isn\'t.'
  });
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
  const repository = "https://github.com/example/slow";
  let reads = 0;
  let release = null;
  // The refresh reads its rows before it reaches the repository: the first read begun is what the next turn meets.
  let begun = null;
  const reading = new Promise((resolve) => { begun = resolve; });
  const slow = async () => {
    reads += 1;
    begun();
    await new Promise((resolve) => { release = resolve; });
    return new Response(JSON.stringify({ message: "unavailable" }), { status: 503 });
  };
  const catalogue = createAppCatalogue({ resources: home.handles, systemContext: () => home.systemContext, config: { appsCatalogue: { repository } }, fetch: slow });
  cleanup.after(async () => {
    useTemplates(null);
    await home.knex("app_catalogues").where({ repository }).del();
  });
  cleanup.after(() => catalogue.close());
  let refreshed = null;
  const outcome = new Promise((resolve) => { refreshed = resolve; });
  const at = Date.now();
  await catalogue.tick(at, refreshed);
  await reading;
  // Due again, as 10 minutes on would make it: only the refresh still running keeps this server from another.
  await home.knex("app_catalogue_claims").where({ name: "refresh" }).update({ due_at: home.knex.raw("now() - interval '1 minute'") });
  await catalogue.tick(at + 11 * 60_000, refreshed);
  // A refresh this turn started would have claimed the row, moving it on 10 minutes, before the turn ended.
  const [claim] = await home.knex("app_catalogue_claims").where({ name: "refresh" }).select(home.knex.raw("due_at <= now() as due"));
  assert.equal(claim.due, true, "the first refresh still running, the next turn claims none");
  assert.equal(reads, 1, "the first refresh still running, the next turn starts none");
  release();
  assert.deepEqual(await outcome, { state: "unreachable", commit: "", problems: ["GitHub answered 503 for https://api.github.com/repos/example/slow/commits/main"] });
});

test("two servers' turns at the same moment read the repository once: whichever claims the refresh", async (context) => {
  const cleanup = cleanupStack(context);
  const repository = "https://github.com/example/claimed";
  await home.knex("app_catalogue_claims").where({ name: "refresh" }).update({ due_at: home.knex.raw("now() - interval '1 minute'") });
  let reads = 0;
  const counted = async () => {
    reads += 1;
    return new Response(JSON.stringify({ message: "unavailable" }), { status: 503 });
  };
  const server = () => createAppCatalogue({ resources: home.handles, systemContext: () => home.systemContext, config: { appsCatalogue: { repository } }, fetch: counted });
  const [one, two] = [server(), server()];
  cleanup.after(() => { one.close(); two.close(); });
  let refreshed = null;
  const outcome = new Promise((resolve) => { refreshed = resolve; });
  const at = Date.now();
  await Promise.all([one.tick(at, refreshed), two.tick(at, refreshed)]);
  assert.equal((await outcome).state, "unreachable");
  assert.equal(reads, 1, "one server read GitHub");
  const [claim] = await home.knex("app_catalogue_claims").where({ name: "refresh" });
  assert.ok(claim.due_at.getTime() > at + 9 * 60_000, "and the next refresh is 10 minutes on");
});

// A test copy never reaches GitHub (D-216, amended): with APP_ENV test, the repository a configuration names is never
// read, and the apps that ship with Mercbot are the catalogue.
test("a test copy reads no repository, even one its configuration names", async () => {
  let reads = 0;
  const counted = async () => {
    reads += 1;
    return new Response("{}", { status: 503 });
  };
  const config = { appsCatalogue: { repository: "https://github.com/example/botapps" } };
  const catalogue = createAppCatalogue({ resources: home.handles, systemContext: () => home.systemContext, config, env: { APP_ENV: "test" }, fetch: counted });
  assert.deepEqual(await catalogue.refresh(), { state: "bundled" });
  await catalogue.tick(Date.now());
  assert.equal(reads, 0);
  catalogue.close();
});
