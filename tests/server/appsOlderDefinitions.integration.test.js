import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, holdRegistryClock } from "../support/appsHome.mjs";
import { asOwner } from "../support/templateTests.mjs";

// An app saved before D-334 (D-334's last paragraph): its tables as they were made then, with no table options and each
// field's options as the registry wrote them (plain choices, no looks, moves, defaults or anything newer), and its
// draft as the save stored it: a records piece with one `filter` field and none of order, select, period, searchIn or
// sorts, a list's plain leading icon, `openDialog` naming its dialog in a string, and a record page's action without
// `confirm`. It loads by names as it was written, tries out exactly as the release before tried it, saves to the same
// stored definition, and its records read and write. The outlines below are what the release before D-334
// gave for this very app and these records, run on its own code.

const TABLES = [
  { key: "clients", fields: [{ key: "name", type: "text", required: true }] },
  {
    key: "jobs",
    fields: [
      { key: "name", type: "text", required: true },
      { key: "status", type: "choice", choices: ["To do", "Doing", "Done"] },
      { key: "client", type: "link", target: "clients" },
      { key: "due", type: "date" },
      { key: "done", type: "yesno" },
      { key: "hours", type: "number", min: 0, max: 100 },
      { key: "notes", type: "longtext" }
    ]
  }
];

/** Each field's options as the release before stored them, by "table.field"; `{clients}` stands for a table's id. */
const STORED_OPTIONS = {
  "clients.name": { required: true },
  "jobs.name": { required: true },
  "jobs.status": { choices: ["To do", "Doing", "Done"] },
  "jobs.client": { target: "{clients}" },
  "jobs.due": {},
  "jobs.done": {},
  "jobs.hours": { max: 100, min: 0 },
  "jobs.notes": {}
};

/** The app as its Builder wrote it, by names. */
const NAMED = {
  home: "jobs",
  screens: {
    jobs: {
      data: {
        open: { from: "jobs", where: "=done == false", sort: "name" },
        hours: { from: "jobs", groupBy: "status", sum: "hours" }
      },
      content: [
        { type: "records", kind: "list", from: "jobs", name: "job", title: "=row.name", supporting: "=row.status", tick: "done", filter: "status", search: "Find a job", sort: "name", open: "job", fields: ["name", "status", "client", "due", "hours", "notes"], empty: "No jobs yet." },
        { type: "list", rows: "=data.open", title: "=row.name", supporting: "=row.status", leading: { icon: "check" }, empty: "Nothing open." },
        { type: "totals", label: "Hours", rows: "=data.hours", empty: "No hours yet." },
        { type: "button", label: "Tips", icon: "info", emphasis: "subtle", do: [{ openDialog: "tips" }] },
        { type: "dialog", key: "tips", title: "Tips", content: [{ type: "text", value: "Tick a job when it's done." }] }
      ]
    },
    job: {
      params: { id: { type: "string" } },
      parent: "jobs",
      content: [{
        type: "record",
        from: "jobs",
        name: "job",
        title: "=row.name",
        subtitle: "=row.status",
        fields: ["status", "client", "due", "hours"],
        actions: [{ label: "Start", icon: "done", showIf: '=row.status == "To do"', do: [{ update: { record: "=row", set: { status: "Doing" } } }, { notify: "Started." }] }],
        remove: true
      }]
    }
  }
};

/** The draft's definition as the release before stored it: by ids, `{jobs}` a table's and `{jobs.name}` a field's. */
const STORED = {
  home: "jobs",
  screens: {
    job: {
      params: { id: { type: "string" } },
      parent: "jobs",
      content: [{
        from: "{jobs}",
        name: "job",
        type: "record",
        title: "=row.{jobs.name}",
        fields: ["{jobs.status}", "{jobs.client}", "{jobs.due}", "{jobs.hours}"],
        remove: true,
        actions: [{ do: [{ update: { set: { "{jobs.status}": "Doing" }, record: "=row" } }, { notify: "Started." }], icon: "done", label: "Start", showIf: '=row.{jobs.status} == "To do"' }],
        subtitle: "=row.{jobs.status}"
      }]
    },
    jobs: {
      data: {
        open: { from: "{jobs}", sort: "{jobs.name}", where: "={jobs.done} == false" },
        hours: { sum: "{jobs.hours}", from: "{jobs}", groupBy: "{jobs.status}" }
      },
      content: [
        { from: "{jobs}", kind: "list", name: "job", open: "job", sort: "{jobs.name}", tick: "{jobs.done}", type: "records", empty: "No jobs yet.", title: "=row.{jobs.name}", fields: ["{jobs.name}", "{jobs.status}", "{jobs.client}", "{jobs.due}", "{jobs.hours}", "{jobs.notes}"], filter: "{jobs.status}", search: "Find a job", supporting: "=row.{jobs.status}" },
        { rows: "=data.open", type: "list", empty: "Nothing open.", title: "=row.{jobs.name}", leading: { icon: "check" }, supporting: "=row.{jobs.status}" },
        { rows: "=data.hours", type: "totals", empty: "No hours yet.", label: "Hours" },
        { do: [{ openDialog: "tips" }], icon: "info", type: "button", label: "Tips", emphasis: "subtle" },
        { key: "tips", type: "dialog", title: "Tips", content: [{ type: "text", value: "Tick a job when it's done." }] }
      ]
    }
  }
};

// What the release before's tryout gave for the Jobs screen, its records' ids as the jobs' names ("tap", "door", "sweep").
const JOBS_PARTS = [
  { input: "Find a job", bind: "state.jobs_search" },
  { chips: "jobs_status_values", items: [], total: 0, empty: "Nothing here yet.", menu: "Status", presses: [{ label: "(chip)", press: "content/1/do" }] },
  {
    list: "jobs_shown",
    items: [
      { id: "tap", title: "Fix the tap", supporting: "To do", checked: false },
      { id: "door", title: "Paint the door", supporting: "Doing", checked: false },
      { id: "sweep", title: "Sweep", supporting: "Done", checked: true }
    ],
    total: 3,
    presses: [{ label: "(open an item)", press: "content/2/onOpen" }, { label: "(tick)", press: "content/2/leading/checkbox/do" }]
  },
  { list: "open", items: [{ id: "tap", title: "Fix the tap", supporting: "To do" }, { id: "door", title: "Paint the door", supporting: "Doing" }], total: 2, presses: [] },
  { totals: "Hours", groups: [{ label: "Doing", value: "5" }, { label: "To do", value: "2" }, { label: "Done", value: "1" }] },
  { button: "Tips", press: "content/5/do" },
  { dialog: "tips", title: "Tips", parts: [{ text: "Tick a job when it's done." }] },
  { fab: "Add a job", press: "content/7/do" },
  { dialog: "add_jobs", title: "Add a job", parts: [{ form: "new jobs", fields: ["name", "status", "client", "due", "hours", "notes"], buttons: [{ button: "Add", press: "content/8/content/0/buttons/0/do" }] }] }
];
const JOBS_PHONE = {
  width: "390 px, top to bottom",
  parts: ['input "Find a job"', "0 chips: ", "list of 3: Fix the tap, Paint the door, Sweep", "list of 2: Fix the tap, Paint the door", 'totals "Hours"', 'button "Tips"', 'fab "Add a job"'],
  behind: "nothing"
};
const JOB_TRIED = {
  shown: {
    screen: "job",
    params: { id: "tap" },
    parts: [
      { header: "Fix the tap", subtitle: "To do" },
      { field: "Status", value: "To do" },
      { field: "Client", value: "Acme" },
      { field: "Due", value: "20 May 2026" },
      { field: "Hours", value: "2" },
      {
        actions: "in the top bar",
        parts: [
          { button: "Start", press: "content/2/content/0/do", in: "the bar, as an icon" },
          { button: "Edit", press: "content/2/content/1/do", in: "the bar, as an icon" },
          { button: "Remove", press: "content/2/content/2/do", in: "the bar's ⋮ menu" }
        ]
      },
      {
        dialog: "edit_jobs_record",
        title: "Edit job",
        parts: [{ form: "edit jobs tap", fields: ["status", "client", "due", "hours"], values: { status: "To do", client: "Acme", due: "20 May 2026", hours: "2" }, buttons: [{ button: "Save", press: "content/3/content/0/buttons/0/do", disabled: true }] }]
      }
    ]
  },
  phone: { width: "390 px, top to bottom", parts: ['header "Fix the tap"', 'field "Status"', 'field "Client"', 'field "Due"', 'field "Hours"'], behind: "nothing" }
};

/** `value` with each `{table}` and `{table.field}` as that table's or field's id in `tables`. */
function byIds(value, tables) {
  const ids = new Map(tables.flatMap((table) => [[`{${table.key}}`, table.id], ...table.fields.map((field) => [`{${table.key}.${field.key}}`, field.id])]));
  return JSON.parse(JSON.stringify(value).replace(/\{[a-z_]+(?:\.[a-z_]+)?\}/gu, (name) => ids.get(name) ?? name));
}

/** `value` with each table's and field's id as `{table}` or `{table.field}`: byIds undone. */
function byPlaceholders(value, tables) {
  const names = new Map(tables.flatMap((table) => [[table.id, `{${table.key}}`], ...table.fields.map((field) => [field.id, `{${table.key}.${field.key}}`])]));
  let text = JSON.stringify(value);
  for (const id of [...names.keys()].sort((a, b) => b.length - a.length)) text = text.split(id).join(names.get(id));
  return JSON.parse(text);
}

/** A tried value's record id (an `id`, or the end of an edit form's name) as its record's name in `names` (by id). */
function namedId(key, value, names) {
  if (key === "id" && names.has(String(value))) return names.get(String(value));
  const edit = key === "form" ? /^(edit \S+ )(\S+)$/u.exec(String(value)) : null;
  return edit && names.has(edit[2]) ? `${edit[1]}${names.get(edit[2])}` : value;
}

/** `value` with every record id namedId finds as its record's name. */
const namedIds = (value, names, key = null) => (Array.isArray(value) ? value.map((entry) => namedIds(entry, names))
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, namedIds(entry, names, name)]))
    : namedId(key, value, names));

/**
 * A home whose jobs app was saved by the release before: its tables made, their options as they were stored then (none
 * for a table, STORED_OPTIONS for its fields), its draft STORED, and three jobs and a client. Answers the home, Pat's
 * ctx, the tables and the jobs' names by their ids.
 */
async function olderApp(context, slug) {
  const clock = holdRegistryClock(context);
  const home = await appsHome(context, { slug });
  const ctx = await asOwner(home);
  const { registry, apps, gate } = home.apps;
  for (const table of TABLES) await registry.createTable(ctx.actor, table, home.options);
  const made = await registry.loadTables(home.options);
  const tableIds = made.map((table) => table.id);
  await home.knex("app_tables").whereIn("id", tableIds).update({ options: null });
  for (const table of made) {
    for (const field of table.fields) await home.knex("app_fields").where({ id: field.id }).update({ options: byIds(STORED_OPTIONS[`${table.key}.${field.key}`], made) });
  }
  // The registry trusts the tables it read for a while: past that, it reads them as they are now stored.
  await clock.advance(5000);
  const app = await apps.createApp(ctx.actor, { name: "Jobs" }, home.options);
  const [draft] = await home.knex("app_versions").insert({ app_id: app.id, workspace_id: home.workspaceId, number: null, definition: byIds(STORED, made), summary: "v1", kind: "builder" }).returning("id");
  await home.knex("apps").where({ id: app.id }).update({ draft_version_id: draft.id });
  const acme = await gate.create(ctx, "clients", { name: "Acme" });
  const tap = await gate.create(ctx, "jobs", { name: "Fix the tap", status: "To do", client: acme.id, due: "2026-05-20", hours: 2 });
  const door = await gate.create(ctx, "jobs", { name: "Paint the door", status: "Doing", hours: 5, notes: "Blue." });
  const sweep = await gate.create(ctx, "jobs", { name: "Sweep", status: "Done", done: true, hours: 1 });
  const names = new Map([[String(tap.id), "tap"], [String(door.id), "door"], [String(sweep.id), "sweep"]]);
  return { home, ctx, app, tables: await registry.loadTables(home.options), names, tap, door };
}

test("an app saved before loads by names as its Builder wrote it, its fields' options as they were", async (context) => {
  const { home, app, tables } = await olderApp(context, "apps-older-load");
  const loaded = await home.apps.apps.get(app.slug, { version: "draft" }, home.options);
  assert.deepEqual(loaded.definition, NAMED);
  const options = Object.fromEntries(tables.flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, byPlaceholders(field.options, tables)])));
  assert.deepEqual(options, STORED_OPTIONS);
});

test("an app saved before tries out its list screen exactly as the release before did", async (context) => {
  const { home, ctx, app, names } = await olderApp(context, "apps-older-try-list");
  const tried = await home.apps.trial.tryScreen(ctx, { slug: app.slug, screen: "jobs" }, { phone: true });
  assert.deepEqual(namedIds(tried, names), { shown: { screen: "jobs", parts: JOBS_PARTS }, phone: JOBS_PHONE });
});

test("an app saved before opens its dialog from a string openDialog exactly as the release before did", async (context) => {
  const { home, ctx, app, names } = await olderApp(context, "apps-older-try-dialog");
  const tried = await home.apps.trial.tryScreen(ctx, { slug: app.slug, screen: "jobs", press: "Tips" }, { phone: true });
  const pressed = { button: "Tips", ok: true, saved: [], effects: [{ openDialog: "tips" }] };
  assert.deepEqual(namedIds(tried, names), { pressed, shown: { screen: "jobs", parts: JOBS_PARTS }, phone: JOBS_PHONE });
});

test("an app saved before tries out its record page exactly as the release before did", async (context) => {
  const { home, ctx, app, names, tap } = await olderApp(context, "apps-older-try-record");
  const tried = await home.apps.trial.tryScreen(ctx, { slug: app.slug, screen: "job", params: { id: String(tap.id) } }, { phone: true });
  assert.deepEqual(namedIds(tried, names), JOB_TRIED);
});

test("an app saved before passes the save check and saves to the definition it was stored as", async (context) => {
  const { home, ctx, app, tables } = await olderApp(context, "apps-older-save");
  const { apps } = home.apps;
  const loaded = await apps.get(app.slug, { version: "draft" }, home.options);
  assert.deepEqual(await apps.saveDraft(ctx.actor, app.slug, loaded.definition, "v2", home.options), { errors: [], draftVersionId: String((await apps.find(app.slug, home.options)).draftVersionId) });
  const { draftVersionId } = await apps.find(app.slug, home.options);
  const { definition } = await home.knex("app_versions").where({ id: draftVersionId }).first("definition");
  assert.deepEqual(byPlaceholders(definition, tables), STORED);
});

test("an app saved before, once published, narrows its records by its one filter field", async (context) => {
  const { home, ctx, app } = await olderApp(context, "apps-older-filter");
  const { apps, runtime } = home.apps;
  await apps.publish(ctx.actor, app.slug, {}, home.options);
  const shown = async (state) => (await runtime.query(ctx, { slug: app.slug, version: "live", screen: "jobs", query: "jobs_shown", state })).records.map((row) => row.name);
  assert.deepEqual([await shown({}), await shown({ jobs_status: "Doing" })], [["Fix the tap", "Paint the door", "Sweep"], ["Paint the door"]]);
});

test("an app saved before, once published, writes its records", async (context) => {
  const { home, ctx, app, tables, door } = await olderApp(context, "apps-older-write");
  const { apps, gate } = home.apps;
  await apps.publish(ctx.actor, app.slug, {}, home.options);
  await gate.update(ctx, "jobs", door.id, { status: "Done", done: true });
  await gate.create(ctx, "jobs", { name: "Mow", status: "To do", hours: 3 });
  const id = (key) => tables.find((table) => table.key === "jobs").fields.find((field) => field.key === key).id;
  const rows = (await gate.read(ctx, "jobs")).records.map((row) => [row[id("name")], row[id("status")], row[id("done")], row[id("hours")]]);
  assert.deepEqual(rows.sort(([a], [b]) => a.localeCompare(b)), [["Fix the tap", "To do", null, 2], ["Mow", "To do", null, 3], ["Paint the door", "Done", true, 5], ["Sweep", "Done", true, 1]]);
});

test("an app saved before, once published, still refuses a value past its field's stored maximum", async (context) => {
  const { home, ctx, app } = await olderApp(context, "apps-older-max");
  const { apps, gate } = home.apps;
  await apps.publish(ctx.actor, app.slug, {}, home.options);
  await assert.rejects(gate.create(ctx, "jobs", { name: "Mow", hours: 101 }), (error) => {
    assert.deepEqual([error.statusCode, error.message], [400, "Hours: must be at most 100."]);
    return true;
  });
});
