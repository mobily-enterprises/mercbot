import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts, botDirectoryOf, holdRegistryClock } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring, statementsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createViews } from "../../packages/apps/src/server/views.js";

// The apps' reads ask for the rows they use (the read-then-filter sweep): a details page counts only
// its app's tables, the version list pages without definitions, a copy or a view part reads its own
// view, pins read the apps asked for, a button finds its one bot, and the Builder's overview reads apps
// alone.

/** The bots' directory over the test's bots (botDirectoryOf), counting each read. */
function countedBots(knex) {
  const { directory } = botDirectoryOf(knex);
  const calls = { listHomeBots: 0, findBot: 0 };
  const counted = (name) => (...args) => {
    calls[name] += 1;
    return directory[name](...args);
  };
  return { records: { directory: { listHomeBots: counted("listHomeBots"), findBot: counted("findBot") } }, calls };
}

/** `handle` answering as it does, adding the rows its reads answer to `rows[name]`. */
function counted(handle, rows, name) {
  rows[name] = 0;
  const add = (found) => ((rows[name] += found.length), found);
  return {
    ...handle,
    queryAll: async (...args) => add(await handle.queryAll(...args)),
    query: async (...args) => {
      const answer = await handle.query(...args);
      add(answer.records);
      return answer;
    },
    get: async (...args) => {
      const found = await handle.get(...args);
      if (found) rows[name] += 1;
      return found;
    }
  };
}

/**
 * A home with the apps features started (appsHome) and the bots this test makes, and the apps' parts wired on its
 * handles with the apps' and versions' reads counted in `rows`: `parts.apps`, `parts.views`, `parts.runtime`.
 */
async function home(context, slug) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const bots = countedBots(knex);
  const started = await appsHome(cleanup, { slug, knex, records: bots.records });
  const rows = {};
  const handles = { ...started.handles, apps: counted(started.handles.apps, rows, "apps"), appVersions: counted(started.handles.appVersions, rows, "appVersions") };
  const parts = appsParts({ ...started, handles }, { context, records: bots.records });
  const { apps, gate, registry, practices, systemContext } = parts;
  const runtime = createRuntime({ apps, gate, practices, scripts: { functionsFor: async () => null, runNamed: async () => null } });
  const views = createViews({ resources: handles, records: bots.records, systemContext, registry, apps, runtime });
  const person = { type: "person", id: started.userId, name: "Pat" };
  const bot = { type: "bot", id: "1", name: "Otto" };
  const reset = () => Object.keys(rows).forEach((name) => (rows[name] = 0));
  return { ...started, knex, cleanup, bots, rows, reset, parts: { ...parts, runtime, views }, person, ctx: { options: started.options, actor: bot, via: { kind: "chat", botId: "1" } } };
}

const DEALS = { key: "deals", fields: [{ key: "name", type: "text" }, { key: "stage", type: "text" }] };
const viewDefinition = (stage = "Open") => ({
  data: { all: { from: "deals", where: `=stage == "${stage}"` } },
  content: [{ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }], empty: "Nothing here yet." }]
});
const saveView = async (h, title, stage) =>
  (await h.parts.views.save(h.ctx, { title, definition: viewDefinition(stage) }, { userId: h.userId, botId: null })).view;

test("an app's details count only the tables it uses; pickers and filters get the tables alone", async (context) => {
  const h = await home(context, "narrow-tables");
  const { registry, apps } = h.apps;
  for (const key of ["deals", "people", "notes"]) await registry.createTable(h.person, { key, fields: [{ key: "name", type: "text" }] }, h.options);
  const crm = await apps.createApp(h.person, { name: "CRM" }, h.options);
  const screen = { data: { all: { from: "deals" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }], empty: "Nothing here yet." }] };
  assert.deepEqual((await apps.saveDraft(h.person, crm.slug, { home: "main", screens: { main: screen } }, "", h.options)).errors, []);
  const call = h.browser({ member: { userId: h.userId, workspace: h.workspace } });
  const tables = async (query) => {
    let answer = null;
    const sent = await statementsDuring(h.knex, async () => (answer = await call("GET", `/api/w/${h.workspace.slug}/app-data/tables${query}`)), /count\(\*\)/iu);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    // Every table counted is counted in one statement, one part a table.
    return { tables: answer.body.tables, counts: sent.reduce((total, { sql }) => total + sql.match(/count\(\*\)/giu).length, 0) };
  };

  const every = await tables("");
  assert.deepEqual(every.tables.map((table) => table.key).sort(), ["deals", "notes", "people"]);
  const one = await tables(`?app=${crm.id}`);
  assert.deepEqual(one.tables.map((table) => [table.key, table.count, table.usedBy.map((app) => app.name)]), [["deals", 0, ["CRM"]]]);
  assert.deepEqual([one.counts, every.counts], [1, 3], "the app's one table is counted, not three");
  const brief = await tables("?brief=true");
  assert.deepEqual(brief.tables.map((table) => table.key).sort(), ["deals", "notes", "people"]);
  assert.equal(brief.counts, 0, "nothing is counted for a picker");
  assert.ok(brief.tables.every((table) => !("count" in table) && !("usedBy" in table)), "nor is any app read");
});

test("an app's versions come 50 at a time, newest first, without their definitions", async (context) => {
  const h = await home(context, "narrow-versions");
  const { apps } = h.apps;
  const app = await apps.createApp(h.person, { name: "Big" }, h.options);
  const heavy = { home: "main", screens: { main: { content: [{ type: "text", value: "x".repeat(20000) }] } } };
  await h.handles.apps.withTransaction(h.options, async (txOptions) => {
    for (let number = 1; number <= 55; number += 1) await apps.addVersion(app, h.person, heavy, `Version ${number}`, "builder", txOptions);
  });
  const call = h.browser({ member: { userId: h.userId, workspace: h.workspace } });
  const versions = async (query = "") => {
    const answer = await call("GET", `/api/w/${h.workspace.slug}/apps/${app.slug}/versions${query}`);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };

  let first = null;
  const statements = await statementsDuring(h.knex, async () => (first = await versions()), /from "app_versions"/u);
  assert.equal(first.versions.length, 50, "one page");
  assert.deepEqual(first.versions.slice(0, 2).map((version) => [version.number, version.summary, version.live]), [[55, "Version 55", true], [54, "Version 54", false]]);
  assert.equal(first.more, true);
  assert.ok(statements.length && statements.every((statement) => !statement.sql.includes('"definition"')), "no definition is read");

  const rest = await versions(`?before=${first.versions.at(-1).id}`);
  assert.deepEqual(rest.versions.map((version) => version.number), [5, 4, 3, 2, 1]);
  assert.equal(rest.more, false);
});

/** A home with a deals table and five views, the first two `kept` and `shown`. */
async function viewsHome(context, slug) {
  const h = await home(context, slug);
  await h.apps.registry.createTable(h.person, DEALS, h.options);
  const kept = await saveView(h, "Kept", "Open");
  const shown = await saveView(h, "Shown", "Won");
  for (const name of ["One", "Two", "Three"]) await saveView(h, name, name);
  return { h, kept, shown };
}

/** A published app of one screen whose content is `content`. */
async function publishedApp(h, name, content) {
  const { apps } = h.parts;
  const app = await apps.createApp(h.person, { name }, h.options);
  assert.deepEqual((await apps.saveDraft(h.person, app.slug, { home: "main", screens: { main: { content } } }, "", h.options)).errors, []);
  await apps.publish(h.person, app.slug, {}, h.options);
  return app;
}

test("a copy's update is found and taken from the copied view alone", async (context) => {
  const { h, kept } = await viewsHome(context, "narrow-copies");
  const { apps, views } = h.parts;
  const keeps = await publishedApp(h, "Keeps", [{ type: "view", view: kept.key, copy: true }]);
  await views.save(h.ctx, { view: kept.key, title: "Kept", definition: viewDefinition("Won") }, { userId: h.userId });

  // The app's page offers the copy's update, from the one view it copied.
  const { definition } = await apps.get(keeps.slug, {}, h.options);
  h.reset();
  const screen = `view-${kept.key}`;
  assert.deepEqual(await views.copyUpdates(definition, h.options), [{ screen, view: kept.key, title: "Kept", from: 1, to: 2 }]);
  assert.deepEqual([h.rows.apps, h.rows.appVersions], [1, 1], "the copied view and its live version, of five views");

  // Taking the update reads the copied view, for the update and for the draft's save check, however many views there are.
  const updated = async () => {
    h.reset();
    await views.updateCopy(h.person, keeps.slug, screen, h.options);
    return h.rows.apps + h.rows.appVersions;
  };
  const withFive = await updated();
  for (const name of ["Four", "Five", "Six"]) await saveView(h, name, name);
  const withEight = await updated();
  assert.equal(withEight, withFive, `the home's other views add nothing to the save (${withFive} → ${withEight} rows)`);
  assert.equal((await apps.get(keeps.slug, { version: "draft" }, h.options)).definition.screens[screen].copiedFrom.version, 2);
});

test("saving a draft reads the views it names alone, however many the home has", async (context) => {
  const { h, shown } = await viewsHome(context, "narrow-draft-views");
  const { apps } = h.parts;
  const app = await apps.createApp(h.person, { name: "Drafts" }, h.options);
  const save = async (content) => {
    h.reset();
    const { errors } = await apps.saveDraft(h.person, app.slug, { home: "main", screens: { main: { content } } }, "", h.options);
    return { errors, versions: h.rows.appVersions };
  };
  const plain = [{ type: "text", value: "Hello" }];
  assert.deepEqual(await save(plain), { errors: [], versions: 0 }, "a draft naming no view reads none of the five");
  assert.deepEqual(await save([{ type: "view", view: shown.key }]), { errors: [], versions: 1 }, "one named view, its live version alone");
  for (const name of ["Four", "Five", "Six"]) await saveView(h, name, name);
  assert.deepEqual(await save([{ type: "view", view: shown.key }]), { errors: [], versions: 1 }, "with eight views, still the one");
  // A view that isn't there is refused with every view's key, to pick the right one.
  const missing = await save([{ type: "view", view: "nope" }]);
  assert.deepEqual(missing.errors, [{
    path: "screens.main.content[0].view",
    message: 'there is no view "nope". Did you mean "one"? Views: kept, shown, one, two, three, four, five, six.'
  }]);
});

test("an app that shows a view names it from that view's row alone", async (context) => {
  const { h, shown } = await viewsHome(context, "narrow-shows");
  const shows = await publishedApp(h, "Shows", [{ type: "view", view: shown.key }]);
  h.reset();
  const live = await h.parts.apps.get(shows.slug, {}, h.options);
  assert.equal(live.definition.screens.main.content[0].view, shown.key);
  assert.equal(h.rows.apps, 2, "the app and the view it shows, of five views");
});

test("an app found by its name, any case, reads two rows at most and costs the same with 2 apps or 200", async (context) => {
  const h = await home(context, "narrow-named");
  const { apps } = h.parts;
  const stamp = Math.random().toString(36).slice(2, 8);
  const make = (names, batch) => h.knex("apps").insert(names.map((name, at) => ({
    id: `nn${stamp}${batch}${at}`, workspace_id: h.workspace.id, slug: `${name.toLowerCase().replace(/ /gu, "-")}-${batch}${at}`, name
  })));
  await make(["Recipes", "Budget"], "a");
  const named = async (name) => {
    h.reset();
    let found = null;
    const queries = await queriesDuring(h.knex, async () => (found = await apps.appsNamed(name, h.options)));
    return { names: found.map((app) => app.name), rows: h.rows.apps, queries };
  };
  const few = await named("recipes");
  assert.deepEqual([few.names, few.rows], [["Recipes"], 1]);
  await make(Array.from({ length: 198 }, (_, at) => (at % 50 ? `App ${at}` : "Budget")), "b");
  const many = await named("BUDGET");
  assert.deepEqual([many.names, many.rows, many.queries], [["Budget", "Budget"], 2, few.queries], "two of five Budgets, in as many statements");
  assert.deepEqual((await named("Nowhere")).names, []);
});

test("saving pins reads only the apps asked for", async (context) => {
  const h = await home(context, "narrow-pins");
  const { apps } = h.parts;
  const made = [];
  for (const name of ["One", "Two", "Three", "Four", "Five", "Six"]) made.push(await apps.createApp(h.person, { name }, h.options));
  h.reset();
  assert.deepEqual(await apps.setPins([made[2].id, "a_nope", made[2].id, 7], h.options), [made[2].id]);
  assert.equal(h.rows.apps, 1, "the one real app asked for, of six");
  assert.deepEqual((await apps.list({}, h.options)).pins, [made[2].id]);
});

test("a view part reads the view's screen, tables and style alone", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  const h = await home(context, "narrow-part");
  const { apps, views } = h.apps;
  await h.apps.registry.createTable(h.person, DEALS, h.options);
  const { view } = await views.save(h.ctx, { title: "Open deals", definition: viewDefinition() }, { userId: h.userId, botId: null });
  const call = h.browser({ member: { userId: h.userId, workspace: h.workspace } });
  const base = `/api/w/${h.workspace.slug}/apps`;

  const before = { ...h.bots.calls };
  let part = null;
  const partReads = await queriesDuring(h.knex, async () => (part = await call("GET", `${base}/${view.key}/part`)));
  assert.equal(part.status, 200, JSON.stringify(part.body));
  assert.deepEqual(Object.keys(part.body).sort(), ["app", "screen", "style", "tables"]);
  assert.equal(part.body.app.slug, view.key);
  assert.equal(part.body.screen.content[0].type, "table");
  assert.deepEqual(part.body.tables.map((table) => table.key), ["deals"]);
  assert.deepEqual(h.bots.calls, before, "no bot is read");
  const fullReads = await queriesDuring(h.knex, () => call("GET", `${base}/${view.key}`));
  assert.deepEqual([partReads, partReads < fullReads], [2, true], `the part's own reads, fewer than the app's page (${partReads} against ${fullReads})`);

  const app = await apps.createApp(h.person, { name: "Not a view" }, h.options);
  const notAView = await call("GET", `${base}/${app.slug}/part`);
  assert.deepEqual(
    [notAView.status, notAView.body],
    [404, { error: `No view "${app.slug}".`, code: "apps_view_not_found", params: { view: app.slug } }],
    "an app is no view part"
  );
  const nothing = await call("GET", `${base}/nothing-here/part`);
  assert.deepEqual(
    [nothing.status, nothing.body],
    [404, { error: 'No app "nothing-here".', code: "apps_app_not_found", params: { app: "nothing-here" } }],
    "nothing by that name"
  );
});

test("a view's card in a chat reads its part and the look it's drawn in, not the app's whole page", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  const h = await home(context, "narrow-card");
  const { views } = h.apps;
  await h.apps.registry.createTable(h.person, DEALS, h.options);
  const { view } = await views.save(h.ctx, { title: "Open deals", definition: viewDefinition() }, { userId: h.userId, botId: null });
  const call = h.browser({ member: { userId: h.userId, workspace: h.workspace } });
  const base = `/api/w/${h.workspace.slug}/apps`;
  const full = await call("GET", `${base}/${view.key}`);
  let card = null;
  const before = { ...h.bots.calls };
  const cardReads = await queriesDuring(h.knex, async () => (card = await call("GET", `${base}/${view.key}/part?look=1`)));
  assert.equal(card.status, 200, JSON.stringify(card.body));
  assert.deepEqual(Object.keys(card.body).sort(), ["app", "currency", "screen", "style", "tables", "theme"]);
  // The home's currency, which its money shows in, is the one the app's page says, read with its time zone (kept a minute).
  assert.deepEqual([card.body.app, card.body.theme, card.body.currency], [{ id: full.body.app.id, slug: view.key, name: "Open deals" }, full.body.theme, full.body.currency]);
  assert.deepEqual(h.bots.calls, before, "no bot is read");
  assert.equal(cardReads, 3, "the view, its live version and the home's look");
});

test("a button finds its one bot without listing the home's bots", async (context) => {
  const h = await home(context, "narrow-bots");
  const { knex, userId, workspaceId, options } = h;
  const made = await knex("bots").insert(Array.from({ length: 12 }, (_, index) => ({ made_by: userId, workspace_id: workspaceId, name: `Bot ${index}`, color: "#1E86FC" }))).returning("id");
  const otto = String(made[7].id ?? made[7]);
  h.cleanup.after(() => knex("bots").whereIn("id", made.map((row) => row.id)).del());
  const { registry, gate, apps, runtime } = h.apps;
  await registry.createTable(h.person, { key: "companies", fields: [{ key: "name", type: "text", required: true }, { key: "founded", type: "date" }, { key: "revenue", type: "money" }] }, options);
  const acme = await gate.create({ options, actor: h.person, via: {} }, "companies", { name: "Acme" });
  await apps.createApp(h.person, { name: "Companies" }, options);
  const definition = {
    home: "list",
    screens: { list: { data: { all: { from: "companies" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }, { label: "Founded", value: "=row.founded" }, { label: "Revenue", value: "=row.revenue" }], rowActions: [{ type: "button", label: "Research", do: [{ askBot: { bot: "Bot 7", task: '="Research " + row.name' } }] }], empty: "Nothing here yet." }] } }
  };
  assert.deepEqual((await apps.saveDraft(h.person, "companies", definition, "v1", options)).errors, []);
  await apps.publish(h.person, "companies", {}, options);

  const listed = h.bots.calls.listHomeBots;
  const sent = await runtime.action({ options, userId, actor: h.person }, { slug: "companies", screen: "list", path: "content/0/rowActions/0/do", row: acme.id });
  assert.deepEqual(sent.effects, [{ notify: "Sent to Bot 7" }]);
  assert.equal(h.bots.calls.listHomeBots, listed, "the home's bots aren't listed to find one");
  assert.equal(String((await knex("app_jobs").where({ workspace_id: workspaceId }).first()).bot_id), otto);
});

test("the Builder's overview reads the apps without the views", async (context) => {
  const h = await home(context, "narrow-overview");
  const { userId, options } = h;
  await h.apps.apps.createApp(h.person, { name: "Companies" }, options);
  for (const title of ["A view", "Another view"]) {
    await h.apps.views.save(h.ctx, { title, definition: { content: [{ type: "text", value: "Hello" }] } }, { userId, botId: null });
  }
  const builder = buildAppTools({
    apps: { ...h.apps, apps: h.parts.apps },
    directory: h.bots.records.directory,
    call: options,
    botId: "1",
    conversationId: null,
    userId: null,
    isBuilder: true,
    after: [],
    attempted: [],
    via: null
  });
  h.reset();
  const overview = await builder.appsOverview.execute({}, {});
  assert.deepEqual(overview.apps.map((app) => app.name), ["Companies"]);
  assert.equal(h.rows.apps, 1, "the one app, not the two views");
});

// Saving a view looks once at which apps show it (views.js usesOf): what the Builder may change, and which apps' copies
// to name, come from that one look at every app's live and draft versions, never a second one after the save.
test("saving a view reads the apps that show it once, however many apps the home has", async (context) => {
  const { h, kept } = await viewsHome(context, "narrow-view-uses");
  const { views } = h.parts;
  await publishedApp(h, "Keeps", [{ type: "view", view: kept.key, copy: true }]);
  const saved = async (stage) => {
    h.reset();
    const result = await views.save(h.ctx, { view: kept.key, title: "Kept", definition: viewDefinition(stage) }, { userId: h.userId });
    assert.deepEqual(result.copies, ["Keeps"]);
    return h.rows.apps + h.rows.appVersions;
  };
  const looked = async () => {
    h.reset();
    await views.usesOf(kept.id, h.options);
    return h.rows.apps + h.rows.appVersions;
  };
  const [before, oneLookBefore] = [await saved("Won"), await looked()];
  for (const name of ["Ann", "Ben", "Cal"]) await publishedApp(h, name, [{ type: "text", value: "Hello" }]);
  const [after, oneLookAfter] = [await saved("Lost"), await looked()];
  assert.equal(after - before, oneLookAfter - oneLookBefore, `three more apps cost the save one look's rows (${before} → ${after})`);
});
