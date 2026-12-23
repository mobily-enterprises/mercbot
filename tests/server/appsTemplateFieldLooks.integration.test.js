import assert from "node:assert/strict";
import test from "node:test";
import { __testables, useTemplate } from "../../packages/apps/src/server/templates.js";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner } from "../support/templateTests.mjs";

// A template's update gives an installed home's fields what its new version decorates them with (D-334, D-169's
// amendment of 2026-12-22): a choice's looks, a default and a date-and-time field's reminder, each only where the home's
// field has none of its own. Its moves and table rules are appsTemplateUpdateRules.integration.test.js's.

const { TEMPLATES } = __testables;

/** A ready-made app over `jobs`, its fields as given, taken in for the test and taken out after it. */
function jobsTemplate(context, fields) {
  const template = {
    key: "decorated_jobs",
    name: "Decorated jobs",
    icon: "check",
    glyph: "checklist",
    color: "#386A20",
    audiences: ["personal"],
    description: "Jobs, each with a status.",
    tables: [{ key: "jobs", fields }],
    definition: {
      home: "jobs",
      navigation: { items: [{ screen: "jobs", label: "Jobs", icon: "check" }] },
      screens: { jobs: { content: [{ type: "records", kind: "list", from: "jobs", name: "job", title: "=row.title", chip: { value: "=row.status" }, empty: "No jobs yet." }] } }
    }
  };
  useTemplate(template);
  // Taken out once, however many times a test takes it in.
  context.after(() => {
    const at = TEMPLATES.findIndex((entry) => entry.key === template.key);
    if (at >= 0) TEMPLATES.splice(at, 1);
  });
}

/**
 * A home whose `jobs` table was made before its template decorated it: plain choices, no default, no reminder, unless
 * `own` gives its status and due fields settings of their own.
 */
async function oldJobs(context, slug, own = {}) {
  const home = await appsHome(cleanupStack(context), { slug });
  const ctx = await asOwner(home);
  await home.apps.registry.createTable(ctx.actor, { key: "jobs", fields: [
    { key: "title", type: "text" },
    { key: "status", type: "choice", choices: ["To do", "Done"], ...own.status },
    { key: "due", type: "datetime", ...own.due },
    { key: "kind", type: "choice", choices: ["Small", { value: "Big", tone: "danger" }] }
  ] }, home.options);
  const fieldOf = async (key) => (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "jobs").fields.find((field) => field.key === key);
  return { home, ctx, fieldOf };
}

const DECORATED = [
  { key: "title", type: "text" },
  { key: "status", type: "choice", choices: ["To do", { value: "Done", tone: "success" }], default: "To do" },
  { key: "due", type: "datetime", remind: { who: "members", before: "1h" } },
  { key: "kind", type: "choice", choices: [{ value: "Small", colour: "green" }, "Big"] }
];

test("an update gives a home's existing fields the template's new looks, default and reminder", async (context) => {
  const { home, ctx, fieldOf } = await oldJobs(context, "apps-decorated");
  jobsTemplate(context, DECORATED);
  await home.apps.installTemplate(ctx, "decorated_jobs");
  const [status, due] = [await fieldOf("status"), await fieldOf("due")];
  assert.deepEqual([status.options.looks, status.options.default], [{ Done: { tone: "success" } }, "To do"]);
  assert.deepEqual(due.options.remind, { who: "members", before: "1h" });
});

test("a home's field with looks of its own keeps them through an update", async (context) => {
  const { home, ctx, fieldOf } = await oldJobs(context, "apps-decorated-own");
  jobsTemplate(context, DECORATED);
  await home.apps.installTemplate(ctx, "decorated_jobs");
  assert.deepEqual((await fieldOf("kind")).options.looks, { Big: { tone: "danger" } });
});

test("a home's field with a default or reminder of its own keeps it through an update", async (context) => {
  const { home, ctx, fieldOf } = await oldJobs(context, "apps-decorated-own-default", { status: { default: "Done" }, due: { remind: { who: "members", before: "1d" } } });
  jobsTemplate(context, DECORATED);
  await home.apps.installTemplate(ctx, "decorated_jobs");
  assert.deepEqual([(await fieldOf("status")).options.default, (await fieldOf("due")).options.remind], ["Done", { who: "members", before: "1d" }]);
});

test("a template default that isn't one of the home's choices isn't given", async (context) => {
  const { home, ctx, fieldOf } = await oldJobs(context, "apps-decorated-unfit-default");
  jobsTemplate(context, DECORATED.map((field) => (field.key === "status" ? { ...field, choices: [...field.choices, "Later"], default: "Later" } : field)));
  await home.apps.installTemplate(ctx, "decorated_jobs");
  const status = await fieldOf("status");
  assert.deepEqual([status.options.choices, status.options.default], [["To do", "Done"], undefined]);
});

/** A home whose `jobs` has `count` plain choice fields, the template's update giving each its looks: its transactions. */
async function decoratingMany(context, count) {
  const home = await appsHome(cleanupStack(context), { slug: `apps-decorated-${count}` });
  const ctx = await asOwner(home);
  const keys = Array.from({ length: count }, (_, index) => `kind_${index + 1}`);
  await home.apps.registry.createTable(ctx.actor, { key: "jobs", fields: [{ key: "title", type: "text" }, ...keys.map((key) => ({ key, type: "choice", choices: ["Small", "Big"] }))] }, home.options);
  jobsTemplate(context, [{ key: "title", type: "text" }, ...keys.map((key) => ({ key, type: "choice", choices: [{ value: "Small", colour: "green" }, "Big"] }))]);
  const transactions = await queriesDuring(home.knex, () => home.apps.installTemplate(ctx, "decorated_jobs"), { matching: /^\s*BEGIN/iu });
  const tables = await home.apps.registry.loadTables(home.options);
  const looks = tables.find((table) => table.key === "jobs").fields.filter((field) => field.options.looks).map((field) => field.options.looks);
  return { transactions, looks };
}

// A Learn to program update gave 17 of a home's fields their looks one change at a time, each its own transaction and its
// own notice to the servers, then each next change reading the home's tables again: the update took a second more.
test("an update gives a home's fields their looks in one change: as many transactions for twelve fields as for one", async (context) => {
  const one = await decoratingMany(context, 1);
  const twelve = await decoratingMany(context, 12);
  assert.deepEqual([one.looks.length, twelve.looks.length], [1, 12]);
  assert.deepEqual(twelve.looks[11], { Small: { colour: "green" } });
  assert.equal(twelve.transactions, one.transactions);
});

// A shared table made before the catalog gave its fields looks and moves (D-130, D-334): the next app using it brings
// them to the home's field, as an update brings a template's own, and a field with looks of its own keeps them.
test("a shared table made before the catalog's looks and moves takes them, where its fields have none of their own", async (context) => {
  const home = await appsHome(cleanupStack(context), { slug: "apps-decorated-shared" });
  const ctx = await asOwner(home);
  const { registry, catalog } = home.apps;
  await registry.createTable(ctx.actor, { key: "events", fields: [
    { key: "title", type: "text" },
    { key: "status", type: "choice", choices: ["Planned", "Confirmed", "Cancelled", "Done"] }
  ] }, home.options);
  await registry.createTable(ctx.actor, { key: "todos", fields: [
    { key: "title", type: "text" },
    { key: "priority", type: "choice", choices: ["Low", "Normal", "High", { value: "Urgent", tone: "warning" }] }
  ] }, home.options);
  await catalog.ensureTable(ctx, "events");
  await catalog.ensureTable(ctx, "todos");
  const fieldOf = async (table, key) => (await registry.loadTables(home.options)).find((entry) => entry.key === table).fields.find((field) => field.key === key);
  const status = await fieldOf("events", "status");
  assert.deepEqual([status.options.looks.Confirmed, status.options.moves.Cancelled], [{ tone: "success", colour: "green" }, ["Planned"]]);
  assert.deepEqual((await fieldOf("todos", "priority")).options.looks, { Urgent: { tone: "warning" } });
});
