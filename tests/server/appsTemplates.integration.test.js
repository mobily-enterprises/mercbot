import assert from "node:assert/strict";
import test from "node:test";
import { forkChanged } from "../../migrations/20261207120000_apps_forked.cjs";
import { unforkUnchanged } from "../../migrations/20261211120000_apps_unforked.cjs";
import { linkTemplateApps } from "../../migrations/20261214120000_apps_template_linked.cjs";
import { withTemplateState } from "../../packages/apps/src/server/templateFollow.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner } from "../support/templateTests.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Installing ready-made apps (D-35, stage 3): tables reused or added, never removed; the runtime's install (the
// Builder's) makes the app a draft, which Get BotApps' Install publishes at once (D-293); sample records go through the
// data gate; a clash is reported for the Builder to fix.

// One walk through a home, on purpose: each step installs into the home the steps before it left (a CRM, its copies,
// Canary, the invoices and their fresh copy), as a home gathers apps over time, and what a step checks (copies named
// apart, a table used by several apps, the Templates tab) is about that gathered home. The steps that need nothing
// before them (an unknown template, a sample that doesn't fit, a clash) are their own tests below, each on a home of
// its own.
test("installing ready-made apps", async (context) => {
  const home = await appsHome(context, { slug: "apps-tpl" });
  const { knex, apps: capability, userId, workspaceId, options, ctx: ctxOf } = home;
  const { registry, gate, apps } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const install = (key, settings) => capability.installTemplate(ctx, key, settings);

  // The home already has contacts with its own extra field: it's reused and only gains fields.
  await registry.createTable(ctx.actor, { key: "contacts", fields: [{ key: "name", type: "text", required: true }, { key: "birthday", type: "date" }, { key: "stage", type: "choice", choices: ["Lead", "Customer"] }] }, options);
  const crm = await install("crm", { sample: true });
  assert.deepEqual([crm.app.slug, crm.errors, crm.skipped], ["crm", [], 0]);
  const tables = async () => Object.fromEntries((await registry.loadTables(options)).filter((table) => !table.obsolete).map((table) => [table.key, table.fields.filter((field) => !field.obsolete).map((field) => field.key)]));
  await context.test("a template reuses a home's table, keeping its fields, and adds the shared tables it is built on", async () => {
    // The CRM is built on the shared tables (D-130): contacts keep their fields and gain the shared table's, deals are the
    // shared deals, and each contact's pipeline is a one-to-one extension of them.
    const contactKeys = (await tables()).contacts;
    assert.deepEqual(contactKeys.slice(0, 3), ["name", "birthday", "stage"], "kept its fields");
    assert.deepEqual(contactKeys.slice(3), ["first_name", "last_name", "photo", "organisation", "role", "email", "phone", "mobile", "address", "website", "tags", "owner", "last_contacted", "notes", "comes_from"], "gained the shared table's");
    assert.deepEqual((await tables()).deals, ["title", "contact", "organisation", "amount", "stage", "closes", "owner"]);
    assert.deepEqual((await tables()).crm_contacts, ["contact", "stage", "source", "value", "next_step", "next_step_date"]);
  });
  await context.test("the runtime's install (the Builder's) makes a draft, not published", async () => {
    const draft = await apps.get("crm", { version: "draft" }, options);
    assert.equal(draft.version.draft, true, "a draft, not published");
    assert.equal((await apps.get("crm", {}, options)).definition, null);
  });
  await context.test("a template's sample records go through the data gate", async () => {
    assert.equal((await gate.read(ctx, "deals")).records.length, 2, "sample records added");
    // Each sample deal's Activity entry says the template made it.
    const deals = (await registry.loadTables(options)).find((table) => table.key === "deals");
    const created = await knex("audit_events").where({ workspace_id: workspaceId, action: "create", table_id: String(deals.id) }).orderBy("id").select("via");
    assert.deepEqual(created.map((row) => row.via), [{ kind: "template", template: "crm" }, { kind: "template", template: "crm" }]);
  });

  await context.test("installing a template again is refused unless a copy is asked for, which is named apart", async () => {
    // A template makes one app in a home unless another copy is asked for (the person, 28 Nov): installing it again is
    // refused, naming the app it made, and nothing is added; asked for, the copy is named apart, "CRM copy 2".
    await assert.rejects(install("crm"), {
      message: "This home has CRM from this template already: open it in BotApp Center, or install another copy.",
      code: "apps_template_installed",
      params: { key: "crm", slug: "crm" }
    });
    assert.equal((await knex("apps").where({ workspace_id: workspaceId, template_key: "crm" }).count({ n: "*" }))[0].n, "1");
    assert.equal((await gate.read(ctx, "deals")).records.length, 2, "no sample added again");
    const copy = await install("crm", { again: true });
    assert.deepEqual([copy.app.name, copy.errors], ["CRM copy 2", []]);
    assert.equal((await install("crm", { again: true })).app.name, "CRM copy 3");
  });
  await context.test("a copy of a template that works on its own in the background can't share its things", async () => {
    // Canary works on its own in the background (an hourly check), so a copy of it can't share its things.
    await install("canary");
    await assert.rejects(install("canary", { again: true }), {
      message: "A copy of Canary starts fresh: it does work on its own, which two apps on the same things would each do.",
      code: "apps_template_share_unavailable"
    });
  });
  await context.test("a copy of a template that keeps nothing of its own can't start fresh", async () => {
    // CRM keeps nothing of its own (everything is shared), so a copy of it can't start fresh.
    await assert.rejects(install("crm", { again: true, fresh: true }), {
      message: "A copy of CRM can't start fresh: what it keeps is shared with your other apps. Add a copy that shares instead.",
      code: "apps_template_fresh_unavailable"
    });
  });
  await context.test("a copy that starts fresh has its own tables, and keeps them when brought up to its template", async () => {
    // One that starts fresh has its own tables, named after it, and keeps them when brought up to its template.
    await install("invoices");
    const fresh = await install("invoices", { again: true, fresh: true });
    assert.deepEqual([fresh.app.name, fresh.errors], ["Quotes and invoices copy 2", []]);
    assert.deepEqual((await tables()).invoice_lines_copy_2, ["invoice", "item", "quantity", "unit_price", "amount"], "its own lines table");
    const updated = await capability.updateFromTemplate(ctx, fresh.app.slug);
    assert.deepEqual(updated.errors, []);
    // An app's definition comes back by names.
    const draftText = JSON.stringify((await apps.get(fresh.app.slug, { version: "draft" }, options)).definition);
    assert.ok(/"from":"invoices_copy_2"/u.test(draftText) && !/"(from|table|record)":"invoices"/u.test(draftText), "still on its own tables");
  });
  await context.test("an app's data lists each table it uses with every app that uses it too", async () => {
    // An app's own data, as its details show it: each table it uses, with every app that uses it too.
    const member = home.browser({ member: { userId, workspace: home.workspace } });
    const copyTwo = await apps.find("crm-copy-2", options);
    const { body: used } = await member("GET", `/api/w/${home.workspace.slug}/app-data/tables?app=${copyTwo.id}`);
    const pipeline = used.tables.find((table) => table.key === "crm_contacts");
    assert.deepEqual(pipeline.usedBy.map((entry) => entry.name).sort(), ["CRM", "CRM copy 2", "CRM copy 3"], "the copies share the first one's tables");
  });
  await context.test("the Templates tab says which templates the home has, by app", async () => {
    const tab = await home.browser({ member: { userId, workspace: home.workspace } })("GET", `/api/w/${home.workspace.slug}/apps-templates`);
    assert.deepEqual(tab.body.templates.filter((entry) => entry.inHome).map((entry) => [entry.key, entry.inHome]), [["canary", "canary"], ["crm", "crm"], ["invoices", "quotes-and-invoices"]]);
  });
});

/** A home of its own for one install: its table registry, its options and the install as its owner, Pat. */
async function installHome(context, slug) {
  const { apps: capability, userId, options, ctx: ctxOf } = await appsHome(context, { slug });
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  return { registry: capability.registry, options, ctx, install: (key, settings) => capability.installTemplate(ctx, key, settings) };
}

test("a template's sample records that don't fit an existing table are skipped, not fatal", async (context) => {
  const { registry, options, ctx, install } = await installHome(context, "apps-tpl-sample");
  await registry.createTable(ctx.actor, { key: "candidates", fields: [{ key: "name", type: "text", required: true }, { key: "stage", type: "choice", choices: ["Open", "Closed"] }] }, options);
  const hiring = await install("hiring", { sample: true });
  // Both sample candidates have a stage this table doesn't offer, and both sample roles are in Job openings, which the
  // template keeps to the home's owners and admins (D-138, amended 2026-12-23): Pat, no owner here, adds neither.
  assert.equal(hiring.skipped, 4, "both sample candidates, and both sample roles");
  // The template's stage moves name values this stage hasn't, so they never come (D-169's amendment of 2026-12-22), and
  // the install says what of the app doesn't fit: a candidate's page offers no moves, and the tests that press them.
  assert.deepEqual(hiring.errors, [
    ...[[1, "Interview"], [4, "Offer"], [5, "Hired"], [6, "Rejected"]].map(([at, value]) => ({ path: `tests[${at}].steps[1].press`, message: `no screen has a button "Move to ${value}".` })),
    { path: "screens.candidate.content[0].moves", message: "is the choice field whose moves each record offers: stage has no moves (give it them with field_checks), and candidates has none." }
  ]);
});

test("a template's clash with an existing field of another type is reported, not forced", async (context) => {
  const { registry, options, ctx, install } = await installHome(context, "apps-tpl-clash");
  await registry.createTable(ctx.actor, { key: "items", fields: [{ key: "name", type: "text", required: true }, { key: "quantity", type: "text" }] }, options);
  const stock = await install("stock");
  // Its quantity stays text, so every formula and total that counts with it doesn't pass the draft's check.
  assert.deepEqual(stock.errors, [
    { path: "screens.items.content[1].content[0].where", message: "no such overload: string <= double" },
    { path: "screens.where.data.byPlace.sum", message: '"quantity" must be a number or money field.' },
    { path: "screens.item.content[0].notices[0].showIf", message: "no such overload: string <= double" },
    { path: "screens.item.content[0].actions[0].showIf", message: "no such overload: string > double" },
    { path: "screens.item.content[0].actions[0].do[0].update.set.quantity", message: "no such overload: string - double" },
    { path: "screens.item.content[0].actions[1].do[0].update.set.quantity", message: "no such overload: string + double" }
  ], "the draft didn't pass");
});

test("an unknown template is refused", async (context) => {
  const { install } = await installHome(context, "apps-tpl-unknown");
  await assert.rejects(install("nope"), { message: 'There\'s no template "nope".', code: "apps_template_missing" });
});

// The Contacts and To-dos mini apps (D-130) are built on the shared tables: installed into a home that already keeps
// contacts its own way, they keep everything and only add fields, and their screens find each person's to-dos, each
// list's, a task's subtasks and what's overdue.
test("Contacts and To-dos install on the shared tables, and their screens find what they should", async (context) => {
  const { knex, apps: capability, userId, workspaceId, options, ctx: ctxOf } = await appsHome(context, { slug: "apps-tpl-shared" });
  const { registry, gate, apps, runtime } = capability;
  // Pat is in the home, so to-dos and contacts can be theirs.
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "member", status: "active" });
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  await registry.createTable(ctx.actor, { key: "contacts", fields: [{ key: "name", type: "text", required: true }, { key: "company", type: "text" }, { key: "stage", type: "choice", choices: ["Lead", "Customer"] }] }, options);
  const ann = await gate.create(ctx, "contacts", { name: "Ann", company: "Acme", stage: "Lead" });
  for (const key of ["contacts", "todos"]) {
    const installed = await capability.installTemplate(ctx, key);
    assert.deepEqual(installed.errors, [], key);
    await apps.publish(ctx.actor, installed.app.slug, {}, options);
  }
  const contacts = (await registry.loadTables(options)).find((table) => table.key === "contacts");
  const keys = contacts.fields.filter((field) => !field.obsolete).map((field) => field.key);
  assert.deepEqual(keys.slice(0, 3), ["name", "company", "stage"], "kept as they were");
  assert.deepEqual(keys.slice(3), ["first_name", "last_name", "photo", "organisation", "role", "email", "phone", "mobile", "address", "website", "birthday", "tags", "owner", "last_contacted", "notes", "comes_from"], "and gained the shared table's");
  const general = (await gate.read(ctx, "todo_lists")).records[0];

  await gate.update(ctx, "contacts", ann.id, { tags: ["vip"], owner: String(userId) });
  const call = await gate.create(ctx, "todos", { title: "Call Ann", assignee: String(userId), status: "To do", due: "2020-01-01T09:00:00Z", contact: ann.id, todo_list: general.id });
  await gate.create(ctx, "todos", { title: "Book a room", status: "Done", todo_list: general.id });
  await gate.create(ctx, "todos", { title: "Find her number", parent: call.id, status: "To do" });
  const query = async (slug, screen, name, extra = {}) => (await runtime.query(ctx, { slug, screen, query: name, ...extra })).records.map((record) => record.name ?? record.title);

  assert.deepEqual(await query("contacts", "people", "contacts_shown", { state: { search: "vip", mine: "" } }), ["Ann"]);
  assert.deepEqual(await query("contacts", "people", "contacts_shown", { state: { search: "other", mine: "" } }), []);
  assert.deepEqual(await query("contacts", "people", "contacts_shown", { state: { search: "", mine: "yes" } }), ["Ann"]);
  assert.deepEqual(await query("contacts", "person", "todos_shown", { params: { id: ann.id } }), ["Call Ann"]);
  // A person opens as their record to read; Edit opens the form in a dialog, and saving it keeps the record's page.
  const steps = async (screen, path, values = {}) =>
    (await runtime.action(ctx, { slug: "contacts", screen, path, params: { id: ann.id }, values })).effects;
  assert.deepEqual(await steps("person", "content/6/content/2/do"), [{ openDialog: "edit_contacts_record" }]);
  const saved = await steps("person", "content/10/content/0/buttons/0/do", { name: "Ann Lee" });
  assert.deepEqual(saved.at(-1), { notify: "Saved." });
  assert.equal((await runtime.query(ctx, { slug: "contacts", screen: "person", query: "contacts_record", params: { id: ann.id } })).record.name, "Ann Lee");
  // Cancel is the platform's: the dialog has only Save.
  await assert.rejects(steps("person", "content/10/content/0/buttons/1/do"), { code: "apps_button_not_found" });
  assert.deepEqual(await query("to-dos", "todos", "todos_shown"), ["Call Ann"]);
  assert.deepEqual(await query("to-dos", "todos", "todos_shown_2"), ["Call Ann"]);
  assert.deepEqual(await query("to-dos", "todo_list", "todos_shown", { params: { id: general.id } }), ["Call Ann"], "a list's open to-dos, not their subtasks");
  assert.deepEqual(await query("to-dos", "todo_list", "todos_shown_2", { params: { id: general.id } }), ["Book a room"], "and what's done");
  assert.deepEqual(await query("to-dos", "task", "todos_shown", { params: { id: call.id } }), ["Find her number"]);

  // Its page's Move to Done (the status's moves, D-334) stamps when: the moment it was pressed, on a clock that stands still.
  const pressedAt = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now: pressedAt });
  try {
    await runtime.action(ctx, { slug: "to-dos", screen: "task", path: "content/5/content/3/do", params: { id: call.id } });
  } finally {
    context.mock.timers.reset();
  }
  const done = await gate.get(ctx, "todos", call.id);
  const todos = (await registry.loadTables(options)).find((table) => table.key === "todos");
  const valueOf = (key) => done[todos.fields.find((field) => field.key === key).id];
  assert.equal(valueOf("status"), "Done");
  assert.equal(Date.parse(valueOf("done_on")), pressedAt);
  assert.deepEqual(await query("to-dos", "todos", "todos_shown_2"), []);
});

// The CRM on the shared tables (D-130): a contact joins the pipeline once, from their page (Add a lead), and a second pipeline row
// for one contact is refused; a home that had the old CRM keeps its contacts' stage, which the new screens don't use.
test("the CRM keeps each contact's pipeline in its extension, one row per contact, over an old CRM's contacts", async (context) => {
  const { apps: capability, userId, options, ctx: ctxOf } = await appsHome(context, { slug: "apps-tpl-crm" });
  const { registry, gate, apps, runtime } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  // As the old CRM left them.
  await registry.createTable(ctx.actor, { key: "contacts", fields: [{ key: "name", type: "text", required: true }, { key: "company", type: "text" }, { key: "stage", type: "choice", choices: ["Lead", "Customer", "Lost"] }] }, options);
  const ana = await gate.create(ctx, "contacts", { name: "Ana", company: "Ruiz Design", stage: "Customer" });
  const installed = await capability.installTemplate(ctx, "crm");
  assert.deepEqual(installed.errors, []);
  await apps.publish(ctx.actor, installed.app.slug, {}, options);
  const kept = await gate.get(ctx, "contacts", ana.id);
  const contacts = (await registry.loadTables(options)).find((table) => table.key === "contacts");
  assert.equal(kept[contacts.fields.find((field) => field.key === "stage").id], "Customer", "nothing removed");

  // "Add a lead" on Ana's page, twice: the second is refused.
  const add = { slug: installed.app.slug, screen: "contact", path: "content/12/content/0/buttons/0/do", params: { id: ana.id }, values: { stage: "Lead" } };
  await runtime.action(ctx, add);
  await assert.rejects(runtime.action(ctx, add), { message: "Contact: that record already has one, and it can have only one.", code: "apps_link_unique_taken" });
  const leads = (await runtime.query(ctx, { slug: installed.app.slug, screen: "pipeline", query: "crm_contacts_shown" })).records;
  assert.deepEqual(leads.map((lead) => [lead.contact?.id ?? lead.contact, lead.stage]), [[String(ana.id), "Lead"]]);
  const mine = await runtime.query(ctx, { slug: installed.app.slug, screen: "contact", query: "crm_contacts_shown", params: { id: ana.id } });
  assert.equal(mine.records.length, 1);
});

// "With sample data" fills the CRM's Pipeline (the contacts' extension, D-130) with a row for each sample contact, as
// their deals stand, and each sample deal is its contact's: the sample's links name its own records.
test("the CRM's sample puts its contacts in the pipeline and their deals on their pages", async (context) => {
  const { apps: capability, userId, options, ctx: ctxOf } = await appsHome(context, { slug: "apps-tpl-crm-sample" });
  const { apps, runtime } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const installed = await capability.installTemplate(ctx, "crm", { sample: true });
  assert.deepEqual([installed.errors, installed.skipped], [[], 0]);
  await apps.publish(ctx.actor, installed.app.slug, {}, options);
  const result = (screen, name) => runtime.query(ctx, { slug: installed.app.slug, screen, query: name });
  const query = async (screen, name) => (await result(screen, name)).records;
  const names = new Map((await query("contacts", "contacts_shown")).map((person) => [String(person.id), person.name]));
  const nameOf = (link) => names.get(String(link?.id ?? link));
  const pipeline = (await query("pipeline", "crm_contacts_shown")).map((lead) => [nameOf(lead.contact), lead.stage]).sort();
  assert.deepEqual(pipeline, [["Ana Ruiz", "Qualified"], ["Ben Okafor", "Customer"]]);
  const bars = (await result("pipeline", "byStage")).totals.map((group) => [group.key, group.count]).sort();
  assert.deepEqual(bars, [["Customer", 1], ["Qualified", 1]], "Pipeline's chart has a bar for each stage");
  const deals = (await query("deals", "deals_shown")).map((deal) => [deal.title, nameOf(deal.contact)]).sort();
  assert.deepEqual(deals, [["Support plan", "Ben Okafor"], ["Website refresh", "Ana Ruiz"]]);
});

// The Templates tab's Install (an owner's), through its route: a template on the shared tables makes them (D-130), and
// the app is published at once, ready to use, with no draft left (D-293).
test("installing the CRM from the Templates tab makes the shared tables it uses", async (context) => {
  const home = await appsHome(context, { slug: "apps-tpl-route" });
  const { userId, workspace, apps: capability, options } = home;
  const call = home.browser({ member: { userId, workspace, role: "owner" } });
  const installed = await call("POST", `/api/w/${workspace.slug}/apps-templates/crm/install`, {});
  assert.equal(installed.status, 200, JSON.stringify(installed.body));
  assert.deepEqual(installed.body.errors, []);
  const keys = (await capability.registry.loadTables(options)).filter((table) => !table.obsolete).map((table) => table.key).sort();
  assert.deepEqual(keys, ["address_books", "contact_sources", "contacts", "crm_contacts", "deals", "organisations"]);
});

test("installing a template from the Templates tab publishes it at once, leaving no draft", async (context) => {
  const home = await appsHome(context, { slug: "apps-tpl-route-live" });
  const { knex, userId, workspace, apps: capability, options } = home;
  const call = home.browser({ member: { userId, workspace, role: "owner" } });
  const installed = await call("POST", `/api/w/${workspace.slug}/apps-templates/contacts/install`, {});
  assert.equal(installed.status, 200, JSON.stringify(installed.body));
  assert.deepEqual([installed.body.errors, installed.body.published, installed.body.publishError], [[], true, undefined]);
  const live = await capability.apps.get(installed.body.app.slug, {}, options);
  assert.deepEqual([live.version.number, live.version.draft], [1, false], "its first live version");
  const row = await knex("apps").where({ id: installed.body.app.id }).first("draft_version_id");
  assert.equal(row.draft_version_id, null, "no draft left");
});

// An app remembers the template it came from (D-130), so the Builder can tell when the template has improved and bring
// the app up to date as a draft: the live app keeps working until a person publishes, and the screens it had come back
// for the Builder to carry the person's own changes over. An app made before apps remembered is matched by its name.
test("an app from a template knows when the template has improved, and is brought up to date as a draft", async (context) => {
  const { knex, apps: capability, userId, options, ctx: ctxOf } = await appsHome(context, { slug: "apps-tpl-update" });
  const { apps } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const { app } = await capability.installTemplate(ctx, "contacts");
  await apps.publish(ctx.actor, app.slug, {}, options);
  const stateOf = async (slug) => (await capability.templateStatus(options)).find((entry) => entry.app === slug);
  assert.deepEqual(await stateOf(app.slug), { app: app.slug, name: "Contacts", template: "contacts", matchedBy: "recorded", state: "up to date", published: true });

  // The template has improved since: an older version is recorded.
  await apps.markTemplate(app.id, { key: "contacts", version: "0000000000000000" }, options);
  assert.equal((await stateOf(app.slug)).state, "an update is ready");
  // The person's own change to the live app, which the update hands back.
  const live = (await apps.get(app.slug, {}, options)).definition;
  const mine = { ...live, brief: "A brief of my own." };
  assert.deepEqual((await apps.saveDraft(ctx.actor, app.slug, mine, "Brief of my own", options)).errors, []);
  await apps.publish(ctx.actor, app.slug, {}, options);

  const updated = await capability.updateFromTemplate(ctx, app.slug);
  assert.deepEqual(updated.errors, []);
  assert.equal(updated.previous.brief, "A brief of my own.", "the screens it had, the person's change included");
  const draft = await apps.get(app.slug, { version: "draft" }, options);
  assert.equal(draft.version.draft, true);
  assert.equal(draft.version.summary, "Updated from the ready-made app Contacts");
  assert.equal(draft.definition.home, "people", "the template's screens");
  assert.equal((await apps.get(app.slug, {}, options)).definition.brief, "A brief of my own.", "live unchanged until published");
  assert.equal((await stateOf(app.slug)).state, "up to date");

  // An app made before apps remembered their template: matched by its name, and the Builder checks with the person.
  const { app: older } = await capability.installTemplate(ctx, "crm");
  await knex("apps").where({ id: older.id }).update({ template_key: null, template_version: null });
  assert.deepEqual([(await stateOf(older.slug)).matchedBy, (await stateOf(older.slug)).state], ["name", "can't tell"]);
  assert.deepEqual((await capability.updateFromTemplate(ctx, older.slug)).errors, []);
  assert.equal((await stateOf(older.slug)).state, "up to date");

  // An app of the home's own has no template.
  await apps.createApp(ctx.actor, { name: "Garden log" }, options);
  assert.equal(await stateOf("garden-log"), undefined);
  await assert.rejects(capability.updateFromTemplate(ctx, "garden-log"), { message: "Garden log wasn't made from a ready-made template.", code: "apps_template_unknown" });
});

// Installing a template costs what its own tables, app and sample cost, never what the home already has: the same
// statements in a home with 2 other apps and tables as in one with 30.
test("installing a template costs the same in a full home as in a nearly empty one", async (context) => {
  // One connection for both homes, closed once both have cleaned up.
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const installCost = async (slug, others) => {
    const home = await appsHome(cleanup, { slug, knex });
    const { apps: capability, userId, ctx: ctxOf, options } = home;
    const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
    for (let index = 0; index < others; index += 1) {
      await capability.registry.createTable(ctx.actor, { key: `other_${index}`, fields: [{ key: "name", type: "text" }] }, options);
      await capability.apps.createApp(ctx.actor, { name: `Other ${index}` }, options);
    }
    // The clock stands still while it's counted: the registry trusts its cached tables for 5 s, and a cache that ran
    // out halfway through one install and not the other would count its 2 reads in one home only.
    context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    try {
      return await queriesDuring(knex, () => capability.installTemplate(ctx, "invoices", { sample: true }));
    } finally {
      context.mock.timers.reset();
    }
  };
  const few = await installCost("apps-tpl-cost-few", 2);
  const many = await installCost("apps-tpl-cost-many", 30);
  assert.equal(many, few);
});

// The repairs below (migrations of 7, 11 and 14 Dec) read the words installing wrote when they ran, "From the To-dos
// template" and "Updated from the To-dos template"; a version now says "From the ready-made app To-dos". Each repair's
// test puts its home's versions back in the words the repair met.
const inWordsTheRepairsMet = (knex, workspaceId) => knex.raw(
  "update app_versions v set summary = regexp_replace(v.summary, '^(From|Updated from) the ready-made app (.*)$', '\\1 the \\2 template') " +
    "from apps a where a.id = v.app_id and a.workspace_id = ?",
  [workspaceId]
);

// An app's template update is the person's choice (D-141, D-162; the owner, 29 Nov: "I don't want to automatically
// spend people's tokens. And they might not want to update it"): an app made from a template and never changed says
// its template has improved, and takes the new version, published, only when an owner or admin asks, with no AI; a
// change to its screens or scripts makes it a fork, which is refused there, its update being the Builder's to explain
// (compareWithTemplate, which changes nothing) and merge.
test("an app takes its template's update only when asked, and a fork is compared, not updated", async (context) => {
  const home = await appsHome(context, { slug: "apps-tpl-follow" });
  const { knex, apps: capability, userId, workspaceId, options, ctx: ctxOf } = home;
  const { apps, scripts } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const state = async (slug) => withTemplateState((await apps.get(slug, {}, options)).app);
  const live = async (slug) => (await apps.get(slug, {}, options)).version.number;
  // The template "improves": the app's recorded version is an older one.
  const improve = (slug) => knex("apps").where({ workspace_id: workspaceId, slug }).update({ template_version: "older" });

  for (const key of ["budget", "canary", "habits"]) {
    const { app } = await capability.installTemplate(ctx, key);
    await apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  }
  assert.deepEqual([(await state("budget")).forked, (await state("budget")).templateUpdate, await live("budget")], [false, false, 1], "installed: current, no fork");

  await improve("budget");
  assert.deepEqual([(await state("budget")).templateUpdate, await live("budget")], [true, 1], "it says it has updates, and waits");
  assert.deepEqual(await capability.takeTemplateUpdate("budget", ctx.actor, options), { updated: true, forked: false });
  const taken = await state("budget");
  assert.deepEqual([taken.forked, taken.templateUpdate, await live("budget")], [false, false, 2], "it took the new version, published");
  assert.deepEqual(await capability.takeTemplateUpdate("budget", ctx.actor, options), { updated: false, forked: false }, "once: it's current now");
  assert.equal(await live("budget"), 2);

  // One never published stays a draft, brought up to date: an update publishes only what was live.
  const { app: unpublished } = await capability.installTemplate(ctx, "watchlist");
  await improve(unpublished.slug);
  await capability.takeTemplateUpdate(unpublished.slug, ctx.actor, options);
  const draftOnly = await apps.get(unpublished.slug, { version: "draft" }, options);
  assert.deepEqual([draftOnly.app.liveVersionId, draftOnly.version.draft], [null, true], "still not published");
  assert.equal((await state(unpublished.slug)).templateUpdate, false, "but up to date");

  // A person's (or the Builder's) change to its screens forks it; a fork says it has updates and is refused here.
  const draft = await apps.get("budget", { version: "draft" }, options);
  const screen = Object.keys(draft.definition.screens)[0];
  const changed = structuredClone(draft.definition);
  changed.screens[screen].content.unshift({ type: "text", value: "My own note" });
  const { errors } = await apps.saveDraft(ctx.actor, "budget", changed, "My own change", options);
  assert.deepEqual(errors, []);
  assert.equal((await state("budget")).forked, true);
  await improve("budget");
  assert.equal((await state("budget")).templateUpdate, true);
  await assert.rejects(capability.takeTemplateUpdate("budget", ctx.actor, options), {
    message: "Budget has its own changes: ask the Builder what its template's update would change, then to merge it.",
    code: "apps_template_forked"
  });
  assert.equal(await live("budget"), 2, "a fork isn't updated");

  // The Builder's first step for a fork: what the update would change, changing nothing.
  const compared = await capability.compareWithTemplate(options, "budget");
  assert.deepEqual([compared.forked, compared.upToDate, compared.screens.changed.map((part) => part.key)], [true, false, [screen]]);
  assert.deepEqual(compared.screens.changed[0].yours.content[0], { type: "text", value: "My own note" }, "the person's change shows as theirs");
  assert.deepEqual([(await apps.get("budget", { version: "draft" }, options)).version.summary, (await state("budget")).templateUpdate], ["My own change", true], "comparing changed nothing");

  // An update completes the shared tables an app is built on too, and the comparison says which fields it would add:
  // Contacts without its shared table's Website field.
  const { app: contactsApp } = await capability.installTemplate(ctx, "contacts");
  const contactsTable = (await capability.registry.loadTables(options)).find((table) => table.key === "contacts");
  await apps.removeField(ctx.actor, contactsTable.fields.find((field) => field.key === "website").id, options);
  const lacking = await capability.compareWithTemplate(options, contactsApp.slug);
  assert.deepEqual(lacking.newFields.map((entry) => [entry.table, entry.fields.map((field) => field.key)]), [["contacts", ["website"]]]);

  // So does a change to its scripts.
  const [script] = __testables.TEMPLATES.find((template) => template.key === "canary").scripts;
  assert.deepEqual((await scripts.save(ctx.actor, "canary", { ...script, summary: "Mine now" }, options)).errors, []);
  assert.equal((await state("canary")).forked, true);

  // Apps made before this: unchanged since install they follow (habits); one with a version its template didn't make (a
  // screen's change, a script's) is a fork.
  await knex("apps").where({ workspace_id: workspaceId }).update({ forked_at: null });
  await inWordsTheRepairsMet(knex, workspaceId);
  await forkChanged(knex);
  const forked = await knex("apps").where({ workspace_id: workspaceId }).whereNotNull("forked_at").orderBy("slug").pluck("slug");
  assert.deepEqual(forked, ["budget", "canary"]);
});

// An update that failed once marked its app a fork, though nothing of it stayed (the owner, 30 Nov: "Why am I not
// getting the ability to just update?"). Migration 20261211120000_apps_unforked.cjs repairs those apps: a template app
// marked forked with no change of its own (every version its template's, no script saved or removed by the Builder)
// follows its template again; one really changed stays a fork, whether its change made a version of its own or went,
// as a script's does, into the draft its template made.
test("the repair unforks a template app with no change of its own, and keeps a changed one a fork", async (context) => {
  const home = await appsHome(context, { slug: "apps-tpl-unfork" });
  const { knex, apps: capability, userId, workspaceId, options, ctx: ctxOf } = home;
  const { apps, scripts } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const builder = { type: "bot", id: "1", name: "Mercbot" };
  const scriptOf = (key) => __testables.TEMPLATES.find((template) => template.key === key).scripts[0];
  // Updated from its template and published, then marked forked by an update that failed.
  for (const key of ["habits", "budget"]) {
    const { app } = await capability.installTemplate(ctx, key);
    await apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  }
  // A screen changed: a version of its own.
  const draft = await apps.get("budget", { version: "draft" }, options);
  const changed = structuredClone(draft.definition);
  changed.screens[Object.keys(changed.screens)[0]].content.unshift({ type: "text", value: "My own note" });
  assert.deepEqual((await apps.saveDraft(builder, "budget", changed, "My own change", options)).errors, []);
  // Never published: a script the Builder changed, and one it took away, each in the draft its template made.
  await capability.installTemplate(ctx, "invoices");
  assert.deepEqual((await scripts.save(builder, "quotes-and-invoices", { ...scriptOf("invoices"), summary: "Mine now" }, options)).errors, []);
  await capability.installTemplate(ctx, "orders");
  await scripts.remove(builder, "customer-orders", scriptOf("orders").key, options);
  const summaries = await knex("app_versions").whereIn("app_id", knex("apps").where({ workspace_id: workspaceId, slug: "quotes-and-invoices" }).select("id")).pluck("summary");
  assert.deepEqual(summaries, ["From the ready-made app Quotes and invoices"], "a script's change made no version of its own");
  // The Builder's script row is enough by itself: an older home's audit may not reach back to the change.
  const invoices = await knex("apps").where({ workspace_id: workspaceId, slug: "quotes-and-invoices" }).first("id");
  await knex("audit_events").where({ workspace_id: workspaceId, action: "script" }).whereRaw("via->>'appId' = ?", [invoices.id]).delete();
  await knex("apps").where({ workspace_id: workspaceId, slug: "habit-tracker" }).update({ forked_at: knex.fn.now() });
  const forked = () => knex("apps").where({ workspace_id: workspaceId }).whereNotNull("forked_at").orderBy("slug").pluck("slug");
  assert.deepEqual(await forked(), ["budget", "customer-orders", "habit-tracker", "quotes-and-invoices"]);

  await inWordsTheRepairsMet(knex, workspaceId);
  await unforkUnchanged(knex);
  assert.deepEqual(await forked(), ["budget", "customer-orders", "quotes-and-invoices"]);
});

// Apps made from a template before apps remembered which (`template_key`, 26 Nov) never offered its updates (the owner,
// 1 Dec). Migration 20261214120000_apps_template_linked.cjs links each to the template its first version names ("From the
// To-dos template", a renamed template's old name too), at a version none of the template's, so it shows Has updates and
// takes it with every record; one changed since is linked as a fork; an app the Builder made is left alone.
test("the repair links apps made from a template before links, so they offer its update", async (context) => {
  const home = await appsHome(context, { slug: "apps-tpl-link" });
  const { knex, apps: capability, workspaceId, options } = home;
  const { apps } = capability;
  // Pat, who presses Update, is in the home, as anyone who can press it is: To-dos' tests add a to-do as theirs (its
  // Assignee is who adds it, D-241), and an update runs them as Pat.
  const ctx = await asOwner(home);
  const builder = { type: "bot", id: "1", name: "Mercbot" };
  for (const key of ["todos", "crm", "invoices"]) await capability.installTemplate(ctx, key);
  await apps.createApp(builder, { name: "Contacts" }, options);
  // Made before the link: no template recorded; Invoices installed under its old name.
  await knex("apps").where({ workspace_id: workspaceId }).update({ template_key: null, template_version: null });
  const invoices = await knex("apps").where({ workspace_id: workspaceId, slug: "quotes-and-invoices" }).first("id");
  await knex("app_versions").where({ app_id: invoices.id }).update({ summary: "From the Invoices template" });
  // CRM published, then changed by the Builder: a version of its own.
  await apps.publish(ctx.actor, "crm", { canManage: true }, options);
  const draft = await apps.get("crm", { version: "draft" }, options);
  const changed = structuredClone(draft.definition);
  changed.screens[Object.keys(changed.screens)[0]].content.unshift({ type: "text", value: "My own note" });
  assert.deepEqual((await apps.saveDraft(builder, "crm", changed, "My own change", options)).errors, []);

  await inWordsTheRepairsMet(knex, workspaceId);
  await linkTemplateApps(knex);
  const rows = await knex("apps").where({ workspace_id: workspaceId }).orderBy("slug").select("slug", "template_key", "template_version", "forked_at");
  assert.deepEqual(rows.map((row) => [row.slug, row.template_key, row.template_version, Boolean(row.forked_at)]), [
    ["contacts", null, null, false],
    ["crm", "crm", "linked", true],
    ["quotes-and-invoices", "invoices", "linked", false],
    ["to-dos", "todos", "linked", false]
  ]);
  assert.equal(withTemplateState(await apps.find("to-dos", options)).templateUpdate, true, "it offers its template's update");
  const result = await capability.takeTemplateUpdate("to-dos", ctx.actor, options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.equal(withTemplateState(await apps.find("to-dos", options)).templateUpdate, false, "and is on it once updated");
});

// Shared lists (D-141, D-166): Shopping and Meal planner keep the home's one shopping list in Shopping's tables, so
// each sees the other's things; Gift ideas keeps its wishes as its own kind of list in the shared list_items.
test("list apps share their tables, each seeing its own list", async (context) => {
  const { apps: capability, userId, ctx: ctxOf } = await appsHome(context, { slug: "apps-tpl-lists" });
  const { apps, runtime } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const live = {};
  for (const key of ["shopping_list", "meal_planner", "gift_ideas"]) {
    const { app, errors, skipped } = await capability.installTemplate(ctx, key, { sample: true });
    assert.deepEqual([errors, skipped], [[], 0], key);
    await apps.publish(ctx.actor, app.slug, {}, ctx.options);
    live[key] = app.id;
  }
  const names = async (key, screen, query, field) =>
    (await runtime.query(ctx, { slug: live[key], version: "live", screen, query })).records.map((record) => record[field]).sort();
  const shopping = await names("shopping_list", "list", "wants", "name");
  assert.deepEqual(await names("meal_planner", "shopping", "toGet", "name"), shopping, "one shopping list for both apps");
  assert.deepEqual(shopping, ["Apples", "Bread", "Courgettes", "Fish fillets", "Lasagne sheets", "Maple syrup", "Pasta", "Ricotta", "Taco shells", "Washing-up liquid"], "each app's things are on it");
  assert.deepEqual(await names("gift_ideas", "wishes", "list_items_shown", "title"), ["Bike helmet", "Board game night", "Watercolour set"], "wishes keep their own");
});

// A template that brings scripts (D-141): Canary's job and two buttons are saved into its draft as the person installing
// it, their tests passing, so the draft's buttons find them; nothing it needs (Gmail, AI) is switched on by installing.
test("a template's scripts go into its app's draft, and what it needs stays switched off", async (context) => {
  const { knex, apps: capability, userId, ctx: ctxOf } = await appsHome(context, { slug: "apps-tpl-scripts" });
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const { app, errors } = await capability.installTemplate(ctx, "canary", {});
  assert.deepEqual(errors, []);
  const saved = await knex("app_scripts").where({ app_id: app.id }).select("key", "kind", "draft", "runs_as_user_id").orderBy("key");
  assert.deepEqual(saved.map((row) => [row.key, row.kind, row.draft]), [["check_mail", "job", true], ["draw_it", "action", true], ["judge_again", "action", true]]);
  assert.deepEqual((await capability.apps.find(app.slug, ctx.options)).connectedAccess ?? [], [], "Gmail and AI stay off until an owner or admin allows them");
});

// Templates bring roll-up totals (D-141): an invoice's total follows its lines, each line's amount kept by the
// template's rule (quantity times price) once the app is published.
test("an invoice's total follows its lines, each amount kept by the template's rule", async (context) => {
  const { apps: capability, userId, ctx: ctxOf } = await appsHome(context, { slug: "apps-tpl-totals" });
  const { apps, gate } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const { app, errors } = await capability.installTemplate(ctx, "invoices", {});
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, {}, ctx.options);
  const invoice = await gate.create(ctx, "invoices", { number: "INV-7", issued: "2026-11-28", due: "2026-12-28" });
  await gate.create(ctx, "invoice_lines", { invoice: invoice.id, item: "Chairs", quantity: 4, unit_price: 2500 });
  const desk = await gate.create(ctx, "invoice_lines", { invoice: invoice.id, item: "Desk", quantity: 1, unit_price: 12000 });
  const totalOf = async () => {
    const table = (await capability.registry.loadTables(ctx.options)).find((entry) => entry.key === "invoices");
    return (await gate.get(ctx, "invoices", invoice.id))[table.fields.find((field) => field.key === "total").id];
  };
  assert.equal(await totalOf(), 22000, "4 × 25.00 + 1 × 120.00");
  await gate.update(ctx, "invoice_lines", desk.id, { quantity: 2 });
  assert.equal(await totalOf(), 34000, "a changed quantity changes its amount and the total");
});
