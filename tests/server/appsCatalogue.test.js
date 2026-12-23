import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createAppCatalogue, repositoryOf } from "../../packages/apps/src/server/appCatalogue.js";
import { BUNDLED_TEMPLATES, __testables, templateSummaries, templateVersionNow, templateVersionOf } from "../../packages/apps/src/server/templates.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";

// The ready-made apps checked on demand (D-216, amended): an app is read from the BotApps repository when it is opened,
// the list when the gallery is. A newer app that passes every check takes that one app's place; one that fails, or a
// repository that doesn't answer, changes nothing; what a server read it keeps a few minutes; a test copy never reads.
// GitHub is a stand-in here.

const REPOSITORY = "https://github.com/example/botapps";
// Where an app's file is read: raw, at the configured ref, with no key.
const RAW = (key) => `https://raw.githubusercontent.com/example/botapps/main/templates/${key}.json`;
const CONFIG = { appsCatalogue: { repository: REPOSITORY } };
const bundled = (key) => structuredClone(BUNDLED_TEMPLATES.find((template) => template.key === key));
const originals = new Map(BUNDLED_TEMPLATES.map((template) => [template.key, template]));
const { TEMPLATES } = __testables;

// Every test leaves the ready-made apps as Mercbot ships them.
function restore() {
  TEMPLATES.splice(0, TEMPLATES.length, ...BUNDLED_TEMPLATES);
}

/** A stand-in for GitHub: `files` by key (an app, or a status), `list` the repository's templates/ names. */
function github(state) {
  const reads = [];
  const fetch = async (url) => {
    reads.push(url);
    const answer = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    if (state.down) return answer(503, { message: "unavailable" });
    const listed = /\/contents\/templates\?ref=main$/u.test(url);
    if (listed) return answer(200, (state.list || []).map((name) => ({ name: `${name}.json` })));
    const key = /\/main\/templates\/([a-z0-9_]+)\.json$/u.exec(url)?.[1];
    const file = state.files[key];
    if (file === undefined) return answer(404, "404: Not Found");
    if (typeof file === "function") return file();
    return answer(200, typeof file === "string" ? file : JSON.stringify(file));
  };
  return { fetch, reads };
}

const catalogues = [];
function catalogueOf(state, extra = {}) {
  const warned = [];
  const stand = github(state);
  let clock = 1_000_000;
  const catalogue = createAppCatalogue({
    config: CONFIG,
    fetch: stand.fetch,
    warn: (message, details) => warned.push([message, details]),
    now: () => clock,
    // The bots' library, as the server asks it (mercbot.app-connected botName).
    knowsBot: (slug) => LIBRARY.has(String(slug)),
    ...extra
  });
  catalogues.push(catalogue);
  return { catalogue, reads: stand.reads, warned, later: (ms) => { clock += ms; } };
}
after(() => {
  restore();
  for (const catalogue of catalogues) catalogue.close();
});

test("an app newer in the repository, passing every check, takes that one app's place", async () => {
  restore();
  // A new version: what an app gets from it changed (its brief for the app's bot), and its name with it.
  const todos = { ...bundled("todos"), name: "To-dos, from the repository" };
  todos.definition = { ...todos.definition, brief: "The home's to-dos, from the repository." };
  const { catalogue, reads } = catalogueOf({ files: { todos } });
  await catalogue.freshen(["todos"]);
  assert.deepEqual(reads, [RAW("todos")]);
  assert.equal(templateVersionNow("todos"), templateVersionOf(todos), "its version is the repository's, so apps on it have updates");
  assert.equal(templateSummaries().find((template) => template.key === "todos").name, "To-dos, from the repository");
  assert.equal(TEMPLATES.find((template) => template.key === "contacts"), originals.get("contacts"), "the others stay");
});

test("an app the repository has as it is here changes nothing", async () => {
  restore();
  const { catalogue } = catalogueOf({ files: { todos: bundled("todos") } });
  await catalogue.freshen(["todos"]);
  assert.equal(TEMPLATES.find((template) => template.key === "todos"), originals.get("todos"), "the same object: nothing taken");
});

test("a newer app that fails its checks, or isn't the app named, is never taken, and the log says why", async () => {
  restore();
  const broken = bundled("contacts");
  broken.definition.brief = 42;
  const { catalogue, warned } = catalogueOf({ files: { contacts: broken, todos: { ...bundled("todos"), key: "chores" } } });
  await catalogue.freshen(["contacts", "todos"]);
  assert.equal(TEMPLATES.find((template) => template.key === "contacts"), originals.get("contacts"));
  assert.equal(TEMPLATES.find((template) => template.key === "todos"), originals.get("todos"));
  assert.deepEqual(warned.sort(([one], [other]) => one.localeCompare(other)), [
    ["The ready-made app contacts in the repository wasn't taken in", { problems: ["contacts: brief: is a few plain sentences: what the app's bot is for in this app and how it helps."] }],
    ["The ready-made app todos couldn't be read", { error: 'templates/todos.json names the app "chores"' }]
  ]);
});

// A ready-made app brings the library bots it names (D-148, D-297): one naming a bot this server's library hasn't got is
// refused as a proposal is (appProposals.js), never taken in for every home to add.
test("a newer app naming a bot the library hasn't got is never taken, and the log says why", async () => {
  restore();
  const todos = { ...bundled("todos"), name: "To-dos, with a stranger", bots: ["no-such-bot"] };
  delete todos.bot;
  const { catalogue, warned } = catalogueOf({ files: { todos } });
  await catalogue.freshen(["todos"]);
  assert.equal(TEMPLATES.find((template) => template.key === "todos"), originals.get("todos"));
  assert.deepEqual(warned, [["The ready-made app todos in the repository wasn't taken in", { problems: ['todos: its bot "no-such-bot" isn\'t in the library'] }]]);
});

// A file over the limit is never read whole (the gallery reads up to 200 at once): what the server takes of it stops
// at the limit's next chunk, however much the repository would send.
test("an app's file is read only up to its 512 KB, however much the repository sends", async () => {
  restore();
  const CHUNK = 64 * 1024;
  let sent = 0;
  const endless = () => new Response(new ReadableStream({
    pull(controller) {
      sent += CHUNK;
      controller.enqueue(new Uint8Array(CHUNK).fill(32));
      if (sent >= 8 * 1024 * 1024) controller.close();
    }
  }), { status: 200 });
  const { catalogue, warned } = catalogueOf({ files: { todos: endless } });
  await catalogue.freshen(["todos"]);
  assert.deepEqual(warned, [["The ready-made app todos couldn't be read", { error: "templates/todos.json is larger than 512 KB" }]]);
  // The 9 chunks that pass 512 KB, and the one the stream holds ready ahead of them: 640 KB of the 8 MB on offer.
  assert.equal(sent, 10 * CHUNK);
});

// An app's key goes into GitHub's address: one that isn't an app's name (a path, a query) is never read, whether a
// home's app gives it or the repository's list does.
test("a key that isn't an app's name is never read, from a home's app or the repository's list", async () => {
  restore();
  const odd = ["../../secrets", "todos?x=1", "a/b", "Todos", ""];
  const { catalogue, reads } = catalogueOf({ list: ["../../secrets"], files: {} });
  await catalogue.freshen(odd);
  await catalogue.freshenGallery();
  assert.deepEqual(reads, ["https://api.github.com/repos/example/botapps/contents/templates?ref=main"]);
});

test("an app the repository doesn't have changes nothing, and nothing is said", async () => {
  restore();
  const { catalogue, reads, warned } = catalogueOf({ files: {} });
  await catalogue.freshen(["todos"]);
  assert.deepEqual([reads, warned], [[RAW("todos")], []]);
  assert.equal(TEMPLATES.find((template) => template.key === "todos"), originals.get("todos"));
});

test("an app whose file isn't JSON changes nothing, and the log says why", async () => {
  restore();
  const { catalogue, warned } = catalogueOf({ files: { todos: "{ not json" } });
  await catalogue.freshen(["todos"]);
  const parsing = (() => {
    try {
      JSON.parse("{ not json");
    } catch (error) {
      return error.message;
    }
  })();
  assert.deepEqual(warned, [["The ready-made app todos couldn't be read", { error: parsing }]]);
  assert.equal(TEMPLATES.find((template) => template.key === "todos"), originals.get("todos"));
});

test("an app over 512 KB, or a repository that doesn't answer, changes nothing and never throws", async () => {
  restore();
  const big = { ...bundled("todos"), description: "x".repeat(600 * 1024) };
  const { catalogue, warned } = catalogueOf({ files: { todos: big } });
  await catalogue.freshen(["todos"]);
  const down = catalogueOf({ files: {}, down: true });
  await down.catalogue.freshen(["contacts"]);
  assert.equal(TEMPLATES.find((template) => template.key === "todos"), originals.get("todos"));
  assert.deepEqual([warned, down.warned], [
    [["The ready-made app todos couldn't be read", { error: "templates/todos.json is larger than 512 KB" }]],
    [["The ready-made app contacts couldn't be read", { error: `GitHub answered 503 for ${RAW("contacts")}` }]]
  ]);
});

// Checking an app runs its scripts' tests, seconds of work: a version the checks refused is refused again without them
// when it is read again, its few minutes later, until the repository has another version of it.
test("a version the checks refused is never checked again, nor said again, until the repository changes it", async () => {
  restore();
  const broken = bundled("contacts");
  broken.definition.brief = 42;
  const state = { files: { contacts: broken } };
  const { catalogue, reads, warned, later } = catalogueOf(state);
  await catalogue.freshen(["contacts"]);
  later(5 * 60_000);
  await catalogue.freshen(["contacts"]);
  assert.deepEqual([reads.length, warned.length], [2, 1]);
  const fixed = { ...bundled("contacts"), name: "Contacts, fixed" };
  fixed.definition = { ...fixed.definition, brief: "The home's contacts, fixed." };
  state.files.contacts = fixed;
  later(5 * 60_000);
  await catalogue.freshen(["contacts"]);
  assert.equal(templateVersionNow("contacts"), templateVersionOf(fixed), "its next version is checked and taken");
});

test("an app read is kept a few minutes: opening it again reads nothing, and two opens at once read it once", async () => {
  restore();
  const { catalogue, reads, later } = catalogueOf({ files: { todos: bundled("todos") } });
  await Promise.all([catalogue.freshen(["todos"]), catalogue.freshen(["todos", "todos"])]);
  await catalogue.freshen(["todos"]);
  assert.equal(reads.length, 1);
  later(5 * 60_000);
  await catalogue.freshen(["todos"]);
  assert.equal(reads.length, 2, "read again once its few minutes are up");
});

test("the gallery reads the repository's list: an app new there joins the ready-made apps", async () => {
  restore();
  const fresh = { ...bundled("todos"), key: "packing", name: "Packing lists" };
  const { catalogue, reads } = catalogueOf({ list: ["packing", "todos"], files: { packing: fresh, todos: bundled("todos") } });
  await catalogue.freshenGallery();
  assert.deepEqual(templateSummaries().filter((template) => template.key === "packing").map((template) => template.name), ["Packing lists"]);
  await catalogue.freshenGallery();
  assert.equal(reads.filter((url) => url.includes("/contents/")).length, 1, "the list is kept a few minutes too");
});

test("a gallery whose list can't be read changes nothing, and the log says why", async () => {
  restore();
  const { catalogue, warned } = catalogueOf({ files: {}, down: true });
  await catalogue.freshenGallery();
  assert.deepEqual(warned, [["The ready-made apps' list couldn't be read", { error: "GitHub answered 503 for https://api.github.com/repos/example/botapps/contents/templates?ref=main" }]]);
  assert.deepEqual(TEMPLATES, BUNDLED_TEMPLATES);
});

// What the log says of the list itself, not of each app's read (these apps' files aren't there).
const aboutTheList = (warned) => warned.filter(([message]) => !message.startsWith("The ready-made app "));

test("the gallery reads at most 200 of the apps the repository lists, and the log says it cut the list", async () => {
  restore();
  const list = Array.from({ length: 201 }, (_, index) => `app_${String(index).padStart(3, "0")}`);
  const { catalogue, reads, warned } = catalogueOf({ list, files: {} });
  await catalogue.freshenGallery();
  assert.deepEqual(reads.filter((url) => url.startsWith("https://raw.")), list.slice(0, 200).map(RAW));
  assert.deepEqual(aboutTheList(warned), [["The ready-made apps' list has more apps than Mercbot reads", { listed: 201, read: 200 }]]);
});

test("a list of exactly 200 apps is read whole, and the log says nothing of it", async () => {
  restore();
  const list = Array.from({ length: 200 }, (_, index) => `app_${String(index).padStart(3, "0")}`);
  const { catalogue, reads, warned } = catalogueOf({ list, files: {} });
  await catalogue.freshenGallery();
  assert.equal(reads.filter((url) => url.startsWith("https://raw.")).length, 200);
  assert.deepEqual(aboutTheList(warned), []);
});

// Whether this server can tell an app is behind (registerRoutes' Has updates): once its read from the repository has
// finished, whatever came of it (a failed read leaves the apps Mercbot shipped with, D-221); with no repository, always.
test("an app is known once this server's read of it has finished, a failed read too, and always with no repository", async () => {
  restore();
  const { catalogue } = catalogueOf({ files: { todos: bundled("todos") } });
  const down = catalogueOf({ files: {}, down: true });
  const none = catalogueOf({ files: {} }, { config: {} });
  const reading = catalogue.freshen(["todos"]);
  const whileReading = catalogue.known("todos");
  await Promise.all([reading, down.catalogue.freshen(["contacts"])]);
  assert.deepEqual(
    [whileReading, catalogue.known("todos"), catalogue.known("contacts"), down.catalogue.known("contacts"), none.catalogue.known("todos")],
    [false, true, false, true, true]
  );
});

test("with no repository, or on a test copy, nothing is ever read", async () => {
  restore();
  const none = catalogueOf({ files: {} }, { config: {} });
  const testCopy = catalogueOf({ files: {} }, { env: { APP_ENV: "test" } });
  for (const { catalogue } of [none, testCopy]) {
    await catalogue.freshen(["todos"]);
    await catalogue.freshenGallery();
  }
  assert.deepEqual([none.reads, testCopy.reads], [[], []]);
});

// Check for updates (D-248): the person asks again now, so an app this server read moments before the repository changed
// it is read again, however recently, and its new version taken.
test("Check for updates reads again an app this server read moments ago, and takes its new version", async () => {
  restore();
  const state = { files: { todos: bundled("todos") } };
  const { catalogue, reads, later } = catalogueOf(state);
  await catalogue.freshen(["todos"]);
  const todos = { ...bundled("todos"), name: "To-dos, checked again" };
  todos.definition = { ...todos.definition, brief: "The home's to-dos, checked again." };
  state.files.todos = todos;
  later(1000);
  await catalogue.check(["todos"]);
  assert.deepEqual(reads.filter((url) => url.startsWith("https://raw.")), [RAW("todos"), RAW("todos")]);
  assert.equal(templateVersionNow("todos"), templateVersionOf(todos));
});

// The quality pass (6 Dec): a repository that didn't answer left every app as it was, and the page said "Everything is up
// to date". A check answers the apps it couldn't read, so the page can say so; one the repository doesn't have was read
// (it has nothing newer), and once the repository answers again, none is left out.
test("Check for updates answers the apps whose file it couldn't read, and none once the repository answers", async () => {
  restore();
  const state = { down: true, files: { todos: bundled("todos") } };
  const { catalogue } = catalogueOf(state);
  const unread = [await catalogue.check(["todos", "contacts"])];
  state.down = false;
  unread.push(await catalogue.check(["todos", "contacts"]));
  assert.deepEqual(unread, [["todos", "contacts"], []]);
  const none = catalogueOf({ files: {} }, { config: {} });
  assert.deepEqual(await none.catalogue.check(["todos"]), []);
});

// The list comes from GitHub's API, which answers an address 60 times an hour without a key: a check reads it again only
// once it is a minute old, whoever checks.
test("Check for updates reads the repository's list again only once it is a minute old", async () => {
  restore();
  const { catalogue, reads, later } = catalogueOf({ list: [], files: {} });
  const listReads = () => reads.filter((url) => url.includes("/contents/")).length;
  await catalogue.freshenGallery();
  later(59_000);
  await catalogue.check([]);
  const early = listReads();
  later(1000);
  await catalogue.check([]);
  assert.deepEqual([early, listReads()], [1, 2]);
});

// Its cost: one read of each app's file and one of the repository's list, whether the home has 3 templates' apps or 60.
test("Check for updates reads each app's file once and the repository's list once, at 3 apps or 60", async () => {
  restore();
  const reads = [];
  for (const count of [3, 60]) {
    const keys = Array.from({ length: count }, (_, n) => `app_${String(n).padStart(2, "0")}`);
    const stand = catalogueOf({ list: [], files: {} });
    await stand.catalogue.check([...keys, ...keys]);
    reads.push([stand.reads.filter((url) => url.startsWith("https://raw.")).length, stand.reads.filter((url) => url.includes("/contents/")).length]);
  }
  assert.deepEqual(reads, [[3, 1], [60, 1]]);
});

test("with no repository, or on a test copy, there is nothing to check, and a check reads nothing", async () => {
  restore();
  const none = catalogueOf({ files: {} }, { config: {} });
  const testCopy = catalogueOf({ files: {} }, { env: { APP_ENV: "test" } });
  const named = catalogueOf({ files: {} });
  for (const { catalogue } of [none, testCopy]) await catalogue.check(["todos"]);
  assert.deepEqual([none.catalogue.checks(), testCopy.catalogue.checks(), named.catalogue.checks(), none.reads, testCopy.reads], [false, false, true, [], []]);
});

// A configuration naming something other than a GitHub repository is the copy's mistake: the catalogue isn't made, so the
// server doesn't start, naming it, rather than every home's list of apps failing (it asks whether there is one to check).
test("a catalogue whose repository isn't a GitHub address isn't made, and says why", () => {
  const config = { appsCatalogue: { repository: "https://evil.example/botapps" } };
  assert.throws(() => createAppCatalogue({ config, warn: () => {} }), {
    message: 'appsCatalogue.repository is a GitHub repository\'s address, such as https://github.com/<owner>/<repo>: "https://evil.example/botapps" isn\'t.'
  });
});

test("a repository is named by its GitHub address, and nothing else", () => {
  assert.equal(repositoryOf({}), null);
  assert.deepEqual(repositoryOf({ appsCatalogue: { repository: "https://github.com/example/botapps.git" } }), { owner: "example", name: "botapps", address: REPOSITORY, ref: "main" });
  assert.equal(repositoryOf({ appsCatalogue: { repository: "https://github.com/example/botapps/", ref: "v2" } }).ref, "v2");
  const notGitHub = (given) => ({ message: `appsCatalogue.repository is a GitHub repository's address, such as https://github.com/<owner>/<repo>: "${given}" isn't.` });
  assert.throws(() => repositoryOf({ appsCatalogue: { repository: "https://evil.example/botapps" } }), notGitHub("https://evil.example/botapps"));
  assert.throws(() => repositoryOf({ appsCatalogue: { repository: "https://github.com/../../x" } }), notGitHub("https://github.com/../../x"));
});
