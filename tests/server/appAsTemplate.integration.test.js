import assert from "node:assert/strict";
import test from "node:test";
import { createAppProposals } from "../../packages/apps/src/server/appProposals.js";
import { homeIdOf } from "../../packages/apps/src/server/callOptions.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { appsHome, botDirectoryOf, holdRegistryClock } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { plansDuring, queriesDuring } from "../support/queryCount.mjs";
import { asOwner } from "../support/templateTests.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// An app's design written out as a ready-made app's file (D-300): what proposing it to BotApps sends. Its live version's
// screens, tables and scripts with their tests, by names, and nothing of the home's: no sample, no record, no id.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const { TEMPLATES } = __testables;
const bundled = (key) => TEMPLATES.find((template) => template.key === key);
/** A template as a proposal writes it: never its sample, and its scripts in key order, as the app keeps them. */
const asProposed = ({ sample: _sample, sampleDay: _sampleDay, ...template }) => ({
  ...template,
  ...(template.scripts ? { scripts: [...template.scripts].sort((a, b) => a.key.localeCompare(b.key)) } : {})
});
/** A table's or field's id as the home stores them (t_…, f_…). */
const HOME_ID = /\b[tf]_[a-z0-9]{6,}\b/u;
const LIST = { type: "records", kind: "list", from: "my_stores", title: "=row.name", open: false, add: false, empty: "Nothing here yet." };
/** An app of `count` screens, each listing the stores, every one but the first below it. */
const screensApp = (count) => ({
  home: "s1",
  screens: Object.fromEntries(Array.from({ length: count }, (_, at) => [`s${at + 1}`, { ...(at ? { parent: "s1", title: `Stores ${at + 1}` } : {}), content: [LIST] }]))
});
const SPENT = {
  key: "visit_spent",
  kind: "rule",
  summary: "Keeps what a visit spent at nothing or more",
  settings: { table: "my_store_visits", on: ["create"] },
  code: "function main(input) {\n  return { set: { spent: Math.max(0, Number((input.record || {}).spent || 0)) } };\n}",
  tests: [{ name: "never below nothing", input: { action: "create", record: { spent: -5 } }, expect: { set: { spent: 0 } } }]
};

/**
 * The bots' records as the apps read them (botDirectoryOf), with the bots in use and the library template each is on, as the
 * bots' directory answers them (homeBotJobs): the bot a new app comes with is named by its library template.
 */
function botRecords(knex) {
  const { directory, rules } = botDirectoryOf(knex);
  return {
    rules,
    directory: {
      ...directory,
      homeBotFaces: async () => [],
      ensureMainBot: async () => ({ id: "0", name: "Mercbot", color: "#1C1C1C", made: false }),
      async homeBotJobs(options) {
        const rows = await knex("bots").where({ workspace_id: homeIdOf(options) }).whereNull("archived_at").orderBy("id").select("id", "name", "library_template");
        return rows.map((row) => ({ id: String(row.id), name: row.name, libraryTemplate: row.library_template ?? null, homeTemplate: null, additions: "" }));
      }
    }
  };
}

// Its own timeout (JSKIT's rule for a test that needs more than its 10 s): its nine subtests count in it, 9.5 s alone and
// 10.2 s beside the whole suite's other files (2026-12-16), so twice that.
test("an app's design written out as a ready-made app's file", { timeout: 20_000 }, async (context) => {
  holdRegistryClock(context);
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "apps-as-tpl", knex, records: botRecords(knex) });
  cleanup.after(() => knex("bots").where({ workspace_id: home.workspaceId }).del());
  const { apps: capability, options } = home;
  const { apps, registry, gate, scripts } = capability;
  const ctx = await asOwner(home);
  const publish = (slug) => apps.publish(ctx.actor, slug, { canManage: true }, options);
  const exported = (slug) => capability.appAsTemplate(options, slug);

  const shopping = await capability.installTemplate(ctx, "shopping_list", { sample: true });
  assert.deepEqual([shopping.errors, shopping.skipped], [[], 0]);
  await publish(shopping.app.slug);

  await context.test("an unchanged ready-made app is written out as its template, without its sample", async () => {
    const { template, kind, improves } = await exported(shopping.app.slug);
    assert.deepEqual([kind, improves], ["improvement", "shopping_list"]);
    assert.deepEqual(template, asProposed(bundled("shopping_list")));
  });

  await context.test("a copy checks a ready-made app's file as a proposal is checked, each problem in words", async () => {
    const { template } = await exported(shopping.app.slug);
    // These tests' copy has no library bots (NO_CONNECTED_APPS), so Shopping list's bot is not one of them.
    const { bot: _bot, ...botless } = template;
    assert.deepEqual(await capability.checkTemplate(botless), []);
    const NAME = "no shops chosen yet, nothing to say";
    const wrong = (script) => ({ ...script, tests: script.tests.map((entry) => (entry.name === NAME ? { ...entry, expect: { wrong: true } } : entry)) });
    const broken = { ...template, scripts: template.scripts.map((script) => (script.key === "shop_run" ? wrong(script) : script)) };
    assert.deepEqual(await capability.checkTemplate(broken), [
      "its bot \"weekly-meal-planner\" isn't in the library",
      `script shop_run: its test "${NAME}" failed`
    ]);
  });

  await context.test("a proposal sent is written in the home's Activity, and the app's details read it back as its latest", async () => {
    const sent = [];
    const proposals = { propose: async (proposal, about) => (sent.push([proposal.key, about.homeId]), { url: "https://github.com/o/r/pull/7", number: 7 }) };
    const proposing = createAppProposals({
      auditEvents: home.handles.auditEvents,
      apps,
      appAsTemplate: capability.appAsTemplate,
      scriptChecks: { checkScript: scripts.checkScript, runTests: scripts.runTests },
      knowsBot: () => true,
      proposals
    });
    const owner = { ...ctx, workspaceId: home.workspaceId, canManage: true, homeName: "Apps test", email: "pat@example.com" };
    const app = await apps.find(shopping.app.slug, options);
    assert.deepEqual(await proposing.stateOf(app, owner), { canPropose: true, proposal: null });
    assert.deepEqual(await proposing.propose(owner, shopping.app.slug, "The shopping list as it ships, proposed as it is."), { url: "https://github.com/o/r/pull/7", number: 7 });
    assert.deepEqual(sent, [["shopping_list", home.workspaceId]]);
    const entries = await home.knex("audit_events").where({ workspace_id: home.workspaceId }).whereRaw("(changes ->> 'proposed') IS NOT NULL").select("actor", "via", "action", "changes");
    assert.deepEqual(entries, [{
      actor: ctx.actor,
      via: { kind: "app", appId: String(app.id) },
      action: "app",
      changes: { proposed: { url: "https://github.com/o/r/pull/7", number: 7, kind: "improvement" } }
    }]);
    const { proposal } = await proposing.stateOf(app, owner);
    const [{ at }] = await home.knex("audit_events").where({ workspace_id: home.workspaceId }).whereRaw("(changes ->> 'proposed') IS NOT NULL").select("at");
    assert.deepEqual({ ...proposal, at: new Date(proposal.at).toISOString() }, { url: "https://github.com/o/r/pull/7", at: new Date(at).toISOString() });
  });

  await context.test("an app's latest proposal is its newest, never another app's or another entry, read on the proposals' index", async () => {
    const app = await apps.find(shopping.app.slug, options);
    const entry = (appId, changes) => ({ workspace_id: home.workspaceId, actor: ctx.actor, via: { kind: "app", appId }, action: "app", changes });
    const proposed = (number) => ({ proposed: { url: `https://github.com/o/r/pull/${number}`, number, kind: "improvement" } });
    // Pull request 7 (above), then 8, then 200 of the app's other entries and another app's proposal, all newer. The read
    // takes one row past the page (JSKIT's next-page check): this app's two proposals, none of the 200.
    await knex("audit_events").insert(entry(String(app.id), proposed(8)));
    await knex("audit_events").insert(Array.from({ length: 200 }, (_, at) => entry(String(app.id), { name: { from: `Name ${at}`, to: `Name ${at + 1}` } })));
    await knex("audit_events").insert(entry("another_app", proposed(9)));
    const reading = createAppProposals({ auditEvents: home.handles.auditEvents, apps, appAsTemplate: null, scriptChecks: null, knowsBot: null, proposals: {} });
    let state;
    const plans = await plansDuring(knex, async () => { state = await reading.stateOf(app, { canManage: true, options }); });
    assert.equal(state.proposal.url, "https://github.com/o/r/pull/8");
    assert.deepEqual(plans.map(({ indexes, rowsRead }) => [[...indexes], rowsRead]), [[["ix_audit_events_proposed"], 2]]);
  });

  await context.test("an improved ready-made app has its changed screen and its new field, and none of the home's records or ids", async () => {
    // The home's own record, and the sample's shop, are the home's: neither is in the design.
    await gate.create(ctx, "shopping_shops", { name: "Quintessa Deli 4471" });
    const name = (await registry.loadTables(options)).find((table) => table.key === "shopping_shops").fields.find((field) => field.key === "name").id;
    assert.deepEqual((await gate.read(ctx, "shopping_shops")).records.map((record) => record[name]).sort(), ["Aldi", "Coles", "Corner shop", "Fishmonger", "Quintessa Deli 4471"]);
    await registry.addField(ctx.actor, "shopping_units", { key: "short_name", type: "text", label: "Abbreviation" }, options);
    const definition = structuredClone((await apps.get(shopping.app.slug, {}, options)).definition);
    definition.screens.units.content[0].value = "What things come in: cartons, bunches, kilos.";
    definition.screens.units.content[1].fields.push({ field: "short_name", label: "Short" });
    assert.deepEqual((await apps.saveDraft(ctx.actor, shopping.app.slug, definition, "Units say their short name", options)).errors, []);
    await publish(shopping.app.slug);
    const { template, kind, improves } = await exported(shopping.app.slug);
    assert.deepEqual([kind, improves, template.key], ["improvement", "shopping_list", "shopping_list"]);
    assert.deepEqual(template.definition.screens.units, {
      content: [
        { type: "text", class: "hint", value: "What things come in: cartons, bunches, kilos.", size: "body" },
        {
          type: "records",
          kind: "list",
          from: "shopping_units",
          name: "unit",
          title: "=row.name",
          fields: [{ field: "name", label: "Unit" }, { field: "short_name", label: "Short" }],
          remove: true,
          empty: "No units yet: add cartons, bags or kilos."
        }
      ]
    });
    assert.deepEqual(template.tables, [{ key: "shopping_units", fields: [{ key: "short_name", type: "text", label: "Abbreviation" }] }]);
    assert.deepEqual(template.uses, bundled("shopping_list").uses);
    const text = JSON.stringify(template);
    assert.deepEqual([Object.hasOwn(template, "sample"), Object.hasOwn(template, "sampleDay")], [false, false]);
    assert.deepEqual([text.includes("Fishmonger"), text.includes("Quintessa Deli 4471")], [false, false]);
    assert.equal(HOME_ID.exec(text), null);
  });

  await context.test("a copy that started fresh is written out on its template's own tables", async () => {
    await capability.installTemplate(ctx, "invoices");
    const copy = await capability.installTemplate(ctx, "invoices", { again: true, fresh: true });
    assert.deepEqual([copy.app.name, copy.errors], ["Quotes and invoices copy 2", []]);
    await publish(copy.app.slug);
    const { template, kind, improves } = await exported(copy.app.slug);
    assert.deepEqual([kind, improves], ["improvement", "invoices"]);
    assert.deepEqual(template, asProposed(bundled("invoices")));
    assert.equal(JSON.stringify(template).includes("_copy_"), false);
  });

  await context.test("an app built from nothing is a new one, with a free key, its own tables by keys, its live scripts and its library bot", async () => {
    // Its name's key is Shopping list's, a ready-made app's: it takes the next free one.
    const app = await apps.createApp(ctx.actor, { name: "Shopping list", icon: "star", color: "#0B7A5B" }, options);
    await registry.createTable(ctx.actor, { key: "my_stores", label: "Stores", fields: [{ key: "name", type: "text", required: true }, { key: "kind", type: "choice", choices: ["Grocer", "Market"], label: "Kind of store" }] }, options);
    await registry.createTable(ctx.actor, { key: "my_store_visits", fields: [{ key: "store", type: "link", target: "my_stores", required: true }, { key: "visited_on", type: "date" }, { key: "spent", type: "money", min: 0 }] }, options);
    await registry.addField(ctx.actor, "my_stores", { key: "visits", type: "number", rollup: { from: "my_store_visits", link: "store", measure: "count" } }, options);
    assert.deepEqual((await scripts.save(ctx.actor, app.slug, SPENT, options)).errors, []);
    assert.deepEqual((await apps.saveDraft(ctx.actor, app.slug, screensApp(1), "Stores", options)).errors, []);
    await publish(app.slug);
    // A change in its draft isn't what people use yet: the live script is written out.
    const drafted = { ...SPENT, code: `// Not published yet.\n${SPENT.code}` };
    assert.deepEqual((await scripts.save(ctx.actor, app.slug, drafted, options)).errors, []);
    // Its own bot, on a library template, comes with it by that template.
    const [bot] = await knex("bots").insert({ made_by: home.userId, workspace_id: home.workspaceId, name: "Lena", color: "#1E86FC", library_template: "learner" }).returning("id");
    await knex("apps").where({ id: app.id }).update({ bot_id: bot.id });
    const { template, kind, improves } = await exported(app.slug);
    assert.deepEqual([kind, improves], ["new", null]);
    assert.deepEqual(template, {
      key: "shopping_list_2",
      name: "Shopping list",
      icon: "star",
      color: "#0B7A5B",
      audiences: [],
      description: "Shopping list",
      bot: "learner",
      tables: [
        {
          key: "my_stores",
          label: "Stores",
          fields: [
            { key: "name", type: "text", required: true },
            { key: "kind", type: "choice", choices: ["Grocer", "Market"], label: "Kind of store" },
            { key: "visits", type: "number", rollup: { from: "my_store_visits", link: "store", measure: "count" } }
          ]
        },
        {
          key: "my_store_visits",
          fields: [
            { key: "store", type: "link", target: "my_stores", required: true },
            { key: "visited_on", type: "date" },
            { key: "spent", type: "money", min: 0 }
          ]
        }
      ],
      scripts: [SPENT],
      definition: screensApp(1)
    });
    assert.equal(HOME_ID.exec(JSON.stringify(template)), null);
  });

  await context.test("an app with no published version is refused", async () => {
    const app = await apps.createApp(ctx.actor, { name: "Not yet" }, options);
    await assert.rejects(exported(app.slug), {
      status: 409,
      code: "apps_propose_unpublished",
      message: "Publish the app first: only a published app can be proposed."
    });
  });

  await context.test("writing an app out takes as many statements for 30 screens and 10 scripts as for 3 and 1", async () => {
    const count = async (name, screens, scriptCount) => {
      const app = await apps.createApp(ctx.actor, { name }, options);
      assert.deepEqual((await apps.saveDraft(ctx.actor, app.slug, screensApp(screens), "Stores", options)).errors, []);
      for (let n = 1; n <= scriptCount; n += 1) {
        assert.deepEqual((await scripts.save(ctx.actor, app.slug, { ...SPENT, key: `visit_spent_${n}` }, options)).errors, []);
      }
      await publish(app.slug);
      const { template } = await exported(app.slug);
      assert.deepEqual([Object.keys(template.definition.screens).length, template.scripts.length], [screens, scriptCount]);
      return queriesDuring(knex, () => exported(app.slug));
    };
    const three = await count("Three screens", 3, 1);
    assert.equal(await count("Thirty screens", 30, 10), three);
  });
});
