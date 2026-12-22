import { connectTestDatabase } from "./testDatabase.mjs";
import { __testables as anyapiTestables } from "../../packages/apps/src/server/anyapi.js";
import { startApps } from "./appsFeatures.mjs";
import { botDirectoryOf } from "./appsHome.mjs";
import { testPreviewHome, testPreviewOwner } from "./testPreviewExtensions.mjs";
import { seedChat, seedMessage } from "./chatFixtures.mjs";
import { testServerEnv } from "./testEnv.mjs";

const { tenantOf } = anyapiTestables;

// Test Preview fixtures, made once a browser run by its prepare module (browserTestServers.mjs) on the first worker's
// copy of the browser test database, which every other worker's is made again from. 1) The person
// (testPreviewExtensions.mjs testPreviewOwner): Mercbot's one person, you@mercbot.localhost, made by a temporary API
// server's start and opened with its key, with their first home, made as on Mercbot's first screen (D-295), and named
// Robin Ashby here. 2) That home gets fresh Apps data: a Contacts table with three people, a bot called Otto, and a
// published Contacts app pinned in the sidebar (a list with an "Ask Otto" button, an edit screen, a chart of people by stage, and a public contact form with a thank-you
// screen, not yet made public), plus an unpublished draft that adds a Notes column. A second app,
// Stays, is already public and asks visitors to sign in: each visitor sees and edits only their
// own bookings (vera@example.test has one; someone else has another). A copy built on Mercbot may
// add more to the home (testPreviewHome).
// A Leads app runs scripts: a grade function in a column, a "Top 3" list worked out by a script, a
// Promote button, and a rule on the leads table (scores at most 100; every lead gets a reference).
// An Orders app (D-78) shows a calculated total (price × quantity) in its list, its totals and its edit
// form, and a named formula (with VAT) in a column.
// Views (D-55), each the whole home's: "Contacts by stage", with a card in Vera's chat, "Everyone's
// stages" (two versions) and "One contact"; a Reports app shares the second and keeps a copy of it,
// and shares the third on a person's screen; a Second report shares the second too.
if (!process.env.TEST_DB_NAME || process.env.DB_NAME !== process.env.TEST_DB_NAME) throw new Error("Only for the test database.");
// The person whose home the fixtures fill (testPreviewOwner: Mercbot's one person, or whom a copy built on Mercbot
// names), made with their first home.
const owner = await testPreviewOwner();
// Their name, the same on every machine (Mercbot's first start names its person after the computer's user), so the
// specs check the words that name them exactly: the welcome's and a template's greeting call them Robin.
const PERSON_NAME = "Robin Ashby";

const knex = await connectTestDatabase();
let started = null;
try {
  const user = await knex("users").where({ email: owner }).first();
  const home = user && (await knex("workspaces").where({ owner_user_id: user.id }).orderBy("id").first());
  if (!home) throw new Error(`The fixtures' person, ${owner}, has no home.`);
  // Named in their local account, which each sign-in copies to their profile (JSKIT's local auth), and in the profile.
  const renamed = await knex("auth_local_users").where({ email: owner }).update({ display_name: PERSON_NAME });
  if (renamed !== 1) throw new Error(`The fixtures' person, ${owner}, has ${renamed} local accounts to name, not 1.`);
  await knex("users").where({ id: user.id }).update({ display_name: PERSON_NAME });
  user.display_name = PERSON_NAME;
  const workspaceId = home.id;
  // Everyone here has seen the apps tour (D-278), so it never covers a spec's screens; the specs about it
  // (apps-tour.spec.ts, chats-first-run.spec.ts) make it due for their own run and put this back.
  await knex.raw(
    "insert into person_tours (user_id, apps_due, apps_seen_at) select id, 'welcome', now() from users " +
    "on conflict (user_id) do update set apps_seen_at = excluded.apps_seen_at"
  );
  // Everyone here has said where they are, so "Where are you?" never stands before a spec's home; the country specs
  // take it away for their own person.
  await knex.raw("insert into person_countries (user_id, country) select id, 'AU' from users on conflict (user_id) do nothing");

  await knex.transaction(async (trx) => {
    await trx("app_jobs").where({ workspace_id: workspaceId }).del();
    await trx("app_watches").where({ workspace_id: workspaceId }).del();
    await trx("bots").where({ workspace_id: workspaceId }).whereIn("name", ["Otto", "Vera"]).del();
    await trx("app_themes").where({ workspace_id: workspaceId }).del();
    await trx("app_web_access").where({ workspace_id: workspaceId }).del();
    for (const table of ["app_pins", "app_versions", "apps", "app_settings", "audit_events", "app_fields", "app_tables"]) await trx(table).where({ workspace_id: workspaceId }).del();
    // The home's records, and its drafts' practice copies (D-71), each an AnyAPI tenant under the home's.
    for (const table of ["any_records", "any_resource_configs"]) {
      await trx(table).where({ tenant_id: tenantOf(workspaceId) }).orWhereLike("tenant_id", `${tenantOf(workspaceId)}:p:%`).del();
    }
  });

  // The apps features as the server starts them, on the test database, in a test copy with nothing of this process's
  // environment but its database connection (testServerEnv). The person's calls are their request's, in their home, and
  // the home's bots are the ones made below.
  started = await startApps({ knex, env: testServerEnv({ APP_ENV: "test" }), records: botDirectoryOf(knex) });
  const { registry, gate, apps, scripts, views } = started.apps;
  const options = started.memberOptions(user.id, { id: workspaceId, slug: home.slug });
  const person = { type: "person", id: String(user.id), name: user.display_name || user.username };
  const ctx = { options, actor: person, via: { kind: "data" } };

  await registry.createTable(person, {
    key: "contacts",
    fields: [
      { key: "name", type: "text", required: true },
      { key: "email", type: "email" },
      { key: "stage", type: "choice", choices: ["New", "Active", "Won"] },
      { key: "notes", type: "text" },
      // The figures a table of people compares, with its row buttons (D-173): how often they came, and what they spent.
      { key: "visits", type: "number" },
      { key: "spent", type: "money" }
    ]
  }, options);
  for (const [name, email, stage, visits, spent] of [["Ana Ruiz", "ana@example.test", "Active", 4, 12000], ["Ben Okafor", "ben@example.test", "New", 1, 2500], ["Carla Mendes", "carla@example.test", "Won", 7, 48000]]) {
    await gate.create(ctx, "contacts", { name, email, stage, visits, spent });
  }

  // Bots point at a template (D-98): these at Mercbot's general one, as a bot made with New bot does.
  await knex("bots").insert({ made_by: user.id, workspace_id: workspaceId, name: "Otto", color: "#7E57C2", library_template: "general" });
  // The views tests' own bot: others make Otto the home's shared Builder, which takes its private chat out of view.
  await knex("bots").insert({ made_by: user.id, workspace_id: workspaceId, name: "Vera", color: "#00897B", library_template: "general" });

  const definition = (columns) => ({
    home: "list",
    public: { home: "contact", tables: { contacts: { can: ["create"], write: ["name", "email"] } } },
    navigation: { items: [{ screen: "list", label: "People", icon: "person" }, { screen: "stages", label: "Stages", icon: "chart" }] },
    screens: {
      list: {
        data: { people: { from: "contacts", sort: "name" } },
        content: [{
          type: "table",
          rows: "=data.people",
          columns,
          onRowClick: [{ go: { screen: "edit", params: { id: "=row.id" } } }],
          rowActions: [{ type: "button", label: "Ask Otto", do: [{ askBot: { bot: "Otto", task: '="Find out more about " + row.name' } }] }],
          empty: "Nothing here yet."
        }]
      },
      stages: {
        data: { byStage: { from: "contacts", groupBy: "stage" } },
        content: [{ type: "chart", kind: "bar", label: "People by stage", rows: "=data.byStage" }]
      },
      contact: {
        public: true,
        content: [
          { type: "text", value: "Get in touch", size: "title" },
          { type: "form", table: "contacts", fields: ["name", "email"], buttons: [{ type: "button", label: "Send", emphasis: "primary", do: [{ create: { table: "contacts", values: "=form.values" } }, { go: { screen: "thanks" } }] }] }
        ]
      },
      thanks: { public: true, content: [{ type: "text", value: "Thanks, we'll be in touch." }] },
      edit: {
        parent: "list",
        params: { id: { type: "string" } },
        data: { person: { record: "contacts", id: "=params.id" } },
        content: [{
          type: "form",
          record: "=data.person",
          fields: ["name", "email", "stage", "notes"],
          buttons: [{ type: "button", label: "Save", emphasis: "primary", do: [{ update: { record: "=data.person", set: "=form.values" } }, { notify: '="Saved " + form.name' }, { go: { screen: "list" } }] }]
        }]
      }
    }
  });
  const columns = [{ label: "Name", value: "=row.name" }, { label: "Email", value: "=row.email" }, { label: "Stage", value: "=row.stage", display: "chip" }, { label: "Visits", value: "=row.visits" }, { label: "Spent", value: "=row.spent" }];
  const app = await apps.createApp(person, { name: "Contacts", icon: "person" }, options);
  const check = (result) => {
    if (result.errors?.length) throw new Error(`The fixture app was refused: ${JSON.stringify(result.errors)}`);
  };
  check(await apps.saveDraft(person, app.slug, definition(columns), "People list", options));
  await apps.publish(person, app.slug, {}, options);
  check(await apps.saveDraft(person, app.slug, definition([...columns, { label: "Notes", value: "=row.notes" }]), "Add a Notes column", options));
  await apps.setPins([app.id], options);

  await registry.createTable(person, { key: "bookings", fields: [{ key: "what", type: "text", required: true }, { key: "email", type: "email" }, { key: "nights", type: "number" }] }, options);
  await gate.create(ctx, "bookings", { what: "Vera's stay", email: "vera@example.test", nights: 2 });
  await gate.create(ctx, "bookings", { what: "Someone else's stay", email: "other@example.test", nights: 9 });
  const stays = await apps.createApp(person, { name: "Stays", icon: "calendar" }, options);
  check(await apps.saveDraft(person, stays.slug, {
    home: "mine",
    public: { home: "mine", signIn: "required", signInWith: ["code", "link", "google"], tables: { bookings: { can: ["list", "get", "update"], rows: "own", owner: "email", read: ["what", "nights"], write: ["what", "nights"] } } },
    screens: {
      mine: {
        public: true,
        data: { mine: { from: "bookings", sort: "what" } },
        content: [
          { type: "text", value: '="Bookings for " + visitor.email', size: "title" },
          { type: "table", rows: "=data.mine", columns: [{ label: "Stay", value: "=row.what" }, { label: "Nights", value: "=row.nights" }], onRowClick: [{ go: { screen: "edit", params: { id: "=row.id" } } }], empty: "Nothing here yet." }
        ]
      },
      edit: {
        public: true,
        params: { id: { type: "string" } },
        data: { stay: { record: "bookings", id: "=params.id" } },
        content: [{ type: "form", record: "=data.stay", fields: ["what", "nights"], buttons: [{ type: "button", label: "Save", emphasis: "primary", do: [{ update: { record: "=data.stay", set: "=form.values" } }, { notify: '="Saved"' }, { go: { screen: "mine" } }] }] }]
      }
    }
  }, "Visitors' own bookings", options));
  await apps.publish(person, stays.slug, {}, options);
  await apps.setPublic(person, stays.slug, true, options);

  // What a copy built on Mercbot adds to the home (testPreviewExtensions.mjs): Mercbot adds nothing.
  await testPreviewHome({ knex, home: { id: workspaceId, slug: home.slug }, person, ctx, options, apps: started.apps, check });
  // Leads, with scripts (saved like the Builder does: only with passing tests).
  await registry.createTable(person, { key: "leads", fields: [{ key: "name", type: "text", required: true }, { key: "score", type: "number" }, { key: "stage", type: "choice", choices: ["New", "Hot", "Won"] }, { key: "ref", type: "text" }] }, options);
  for (const [name, score] of [["Dora Lee", 91], ["Eli Park", 64], ["Fay Moss", 30], ["Gus Hill", 77]]) await gate.create(ctx, "leads", { name, score, stage: "New" });
  const leads = await apps.createApp(person, { name: "Leads", icon: "star" }, options);
  const saveScript = async (input) => {
    const result = await scripts.save(person, leads.slug, input, options);
    if (result.errors.length) throw new Error(`The fixture script ${input.key} was refused: ${JSON.stringify(result)}`);
  };
  await saveScript({ key: "grade", kind: "function", summary: "Grades a score: A from 80, B from 50, else C", settings: { params: ["score"] }, code: "function main(score) { return score >= 80 ? 'A' : score >= 50 ? 'B' : 'C' }", tests: [{ name: "A", input: [80], expect: "A" }, { name: "B", input: [50], expect: "B" }, { name: "C", input: [49], expect: "C" }] });
  await saveScript({ key: "top", kind: "source", summary: "The three best leads, numbered", code: "async function main() { const rows = await records.list('leads', { sort: '-score', limit: 3 }); return rows.map((row, index) => ({ place: index + 1, name: row.name, score: row.score })) }", tests: [{ name: "best first", input: null, records: { leads: [{ name: "A", score: 1 }, { name: "B", score: 9 }] }, expect: [{ place: 1, name: "B", score: 9 }, { place: 2, name: "A", score: 1 }] }] });
  await saveScript({ key: "promote", kind: "action", summary: "Marks a lead as won", code: "async function main(input) { const lead = await records.update('leads', input.id, { stage: 'Won' }); return { notify: 'Promoted ' + lead.name } }", tests: [{ name: "won", input: { id: "1" }, records: { leads: [{ id: "1", name: "Dora", stage: "New" }] }, expect: { notify: "Promoted Dora" } }] });
  await saveScript({ key: "lead_rules", kind: "rule", summary: "Scores are at most 100, and every lead gets a reference", settings: { table: "leads" }, code: "async function main({ record }) { if (record.score > 100) return { refuse: 'A score is at most 100.' }; if (!record.ref) return { set: { ref: 'L-' + record.name.slice(0, 3).toUpperCase() } }; return {} }", tests: [{ name: "too high", input: { record: { name: "X", score: 101 } }, expect: { refuse: "A score is at most 100." } }, { name: "reference", input: { record: { name: "Dora", score: 5, ref: null } }, expect: { set: { ref: "L-DOR" } } }] });
  check(await apps.saveDraft(person, leads.slug, {
    home: "list",
    // Its own look (the app's CSS, on the theme's colours as every save's rail asks, D-179): a tinted page, a banner in
    // the error role's colour.
    style: ":root { background: rgb(var(--v-theme-primary-container)); color: rgb(var(--v-theme-on-primary-container)); } .x-banner .app-text--title { color: rgb(var(--v-theme-error)); letter-spacing: 4px; text-transform: uppercase; }",
    screens: {
      list: {
        data: { all: { from: "leads", sort: "name" }, best: { script: "top" } },
        content: [
          { type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }, { label: "Score", value: "=row.score" }, { label: "Grade", value: "=grade(row.score)", display: "chip" }, { label: "Stage", value: "=row.stage" }, { label: "Doubled", value: "=row.score * 2.0" }], rowActions: [{ type: "button", label: "Promote", do: [{ runScript: { script: "promote", input: { id: "=row.id" } } }] }], empty: "Nothing here yet." },
          { type: "text", value: "Top 3", size: "title", class: "banner" },
          { type: "table", rows: "=data.best", columns: [{ label: "#", value: "=string(row.place)" }, { label: "Lead", value: "=row.name" }], empty: "Nothing here yet." }
        ]
      }
    }
  }, "Leads with scripts", options));
  await apps.publish(person, leads.slug, {}, options);

  // Orders, with a calculated field and a named formula (D-78).
  await registry.createTable(person, {
    key: "orders",
    fields: [
      { key: "item", type: "text", required: true },
      { key: "price", type: "money" },
      { key: "quantity", type: "number" },
      { key: "total", type: "money", formula: "=price * quantity" }
    ]
  }, options);
  for (const [item, price, quantity] of [["Mug", 1250, 4], ["Desk", 25000, 1]]) await gate.create(ctx, "orders", { item, price, quantity });
  const orders = await apps.createApp(person, { name: "Orders", icon: "chart" }, options);
  check(await apps.saveDraft(person, orders.slug, {
    home: "list",
    formulas: { with_vat: { params: ["amount"], formula: "=amount * 1.2" } },
    screens: {
      list: {
        data: { all: { from: "orders", sort: "item" }, byItem: { from: "orders", groupBy: "item", sum: "total", grandTotal: true } },
        content: [
          {
            type: "table",
            rows: "=data.all",
            columns: [{ label: "Item", value: "=row.item" }, { label: "Price", value: "=row.price" }, { label: "Quantity", value: "=row.quantity" }, { label: "Total", value: "=row.total" }, { label: "With VAT", value: "=formatMoney(with_vat(row.total))" }],
            onRowClick: [{ go: { screen: "edit", params: { id: "=row.id" } } }],
            empty: "Nothing here yet."
          },
          { type: "totals", label: "Totals by item", rows: "=data.byItem" }
        ]
      },
      edit: {
        parent: "list",
        params: { id: { type: "string" } },
        data: { order: { record: "orders", id: "=params.id" } },
        content: [
          { type: "text", value: '=data.order.item + ": " + formatMoney(with_vat(data.order.total)) + " with VAT"', size: "body" },
          {
            type: "form",
            record: "=data.order",
            fields: ["item", "price", "quantity", "total"],
            buttons: [{ type: "button", label: "Save", emphasis: "primary", do: [{ update: { record: "=data.order", set: "=form.values" } }, { notify: '="Saved " + form.item' }, { go: { screen: "list" } }] }]
          }
        ]
      }
    }
  }, "Orders with totals", options));
  await apps.publish(person, orders.slug, {}, options);

  // Views (D-55).
  const [vera] = await knex("bots").where({ workspace_id: workspaceId, name: "Vera" }).pluck("id");
  const byStage = (kind) => ({
    data: {
      stages: { from: "contacts", groupBy: "stage", grandTotal: true },
      newest: { from: "contacts", sort: "-name", limit: 2 }
    },
    content: [
      { type: "totals", label: "Contacts by stage", rows: "=data.stages" },
      { type: "chart", label: "As a chart", kind, rows: "=data.stages", measure: "count" },
      { type: "table", rows: "=data.newest", columns: [{ label: "Name", value: "=row.name" }], empty: "Nothing here yet." }
    ]
  });
  // Each saved by the person, working with Vera.
  const saveView = async (input) => {
    const saved = await views.save(ctx, input, { botId: vera, userId: user.id });
    if (saved.errors.length) throw new Error(`Fixture view: ${JSON.stringify(saved.errors)}`);
    return saved.view;
  };
  const mine = await saveView({ title: "Contacts by stage", summary: "How many contacts at each stage", definition: byStage("bar") });
  const everyones = await saveView({ title: "Everyone's stages", summary: "First version", definition: byStage("bar") });
  await saveView({ view: everyones.key, title: "Everyone's stages", summary: "As a pie", definition: byStage("pie") });
  const oneContact = await saveView({
    title: "One contact",
    summary: "A contact's stage",
    definition: {
      params: { contact: {} },
      data: { person: { record: "contacts", id: "=params.contact" } },
      content: [{ type: "field", label: "Their stage", value: "=data.person.stage" }]
    }
  });
  const reports = await apps.createApp(person, { name: "Reports", icon: "chart" }, options);
  check(await apps.saveDraft(person, reports.slug, {
    home: "home",
    screens: {
      home: {
        data: { people: { from: "contacts", sort: "name" } },
        content: [
          { type: "text", value: "Shared", size: "body" },
          { type: "view", view: everyones.key },
          { type: "text", value: "Our copy", size: "title" },
          { type: "view", view: everyones.key, copy: true },
          { type: "list", rows: "=data.people", title: "=row.name", onOpen: [{ go: { screen: "person", params: { id: "=row.id" } } }], empty: "Nothing here yet." }
        ]
      },
      person: {
        parent: "home",
        params: { id: {} },
        content: [{ type: "view", view: oneContact.key, params: { contact: "=params.id" } }]
      }
    }
  }, "Reports with views", options));
  await apps.publish(person, reports.slug, {}, options);
  const second = await apps.createApp(person, { name: "Second report", icon: "chart" }, options);
  check(await apps.saveDraft(person, second.slug, {
    home: "home",
    screens: { home: { content: [{ type: "view", view: everyones.key }] } }
  }, "Also shows the view", options));
  await apps.publish(person, second.slug, {}, options);
  // Vera's direct chat with the person (D-112), made once, with her view card in it.
  const direct = await knex("conversations").where({ direct_user_id: user.id, direct_bot_id: vera }).first("id");
  const chatId = direct?.id ?? (await seedChat(knex, { homeId: workspaceId, direct: { userId: user.id, botId: vera } })).id;
  await seedMessage(knex, { homeId: workspaceId, chatId, kind: "view", botId: vera, body: { path: mine.key, title: mine.title, summary: mine.summary } });

  console.log(`Test fixtures ready: home "${home.slug}", app "${app.slug}".`);
} finally {
  // Stopping the features closes the scripts' pool, as a server's shutdown does.
  await started?.stop();
  await knex.destroy();
}
process.exit(0);
