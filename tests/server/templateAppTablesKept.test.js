import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { __testables as appTemplates } from "../../packages/apps/src/server/templates.js";
import { wherePlan } from "../../packages/bots/src/server/bulkData.js";
import { TEMPLATES_DIR } from "../../packages/bots/src/server/templateResults.js";

// A bot that comes with an app keeps its records in that app's tables, as the app has them (the review's Q19, D-148):
// whichever of the two a home adds first makes the table, so a bot whose table had labels or fields of its own decided
// what people saw in the app. templateChecks.test.js holds this for the ten bots that kept their records beside their
// app's; these are the eight whose tables were their app's already, with labels and fields of their own (the test
// pass's 12 Dec review). Each declares the app's tables it works in, their fields as the app has them (its worked-out
// ones left to the app) under the name the home gives them, and a table of its own only for what its app has no place
// for; its words name each table by that name.
const KEPT_IN = {
  // Contract ends and the latest bill: in the bill's notes and /files/chat; the app's Bills have no place for them.
  "household-bills-tracker": { apps: ["subscriptions"], tables: ["organisations", "bills", "subscriptions"] },
  // Where the job is goes in its notes, and the closing date is a Saved job's next step and next date.
  "job-search-helper": { apps: ["job_applications"], tables: ["organisations", "contacts", "job_applications"] },
  "new-starter-onboarding": { apps: ["onboarding"], tables: ["departments", "starters", "onboarding_steps"] },
  // Feeding and repotting go in a plant's notes; its learned pace is the app's, kept by its Watered tick.
  "plant-care": { apps: ["plants"], tables: ["plants"] },
  // Invoices: a quote links to the invoice it became, which the app makes; its price list is the bot's own.
  "quote-writer": { apps: ["invoices"], tables: ["contacts", "organisations", "price_list", "invoices", "quotes", "quote_lines"] },
  // Each item's supplier, and the batches with a use-by date: the Stock app keeps neither.
  "shop-stock-keeper": { apps: ["stock"], tables: ["organisations", "items", "item_suppliers", "use_by_dates"] },
  // Each item's supplier and how many to order of it: the Stock app keeps neither.
  "stock-reorder-planner": { apps: ["stock"], tables: ["organisations", "items", "item_suppliers", "reorders"] },
  "time-off-tracker": { apps: ["leave"], tables: ["leave_requests", "leave_balances"] }
};
const tableName = (key) => key.replace(/_+/gu, " ").replace(/^./u, (first) => first.toUpperCase());
const templateOf = (slug) => JSON.parse(readFileSync(path.join(TEMPLATES_DIR, `${slug}.json`), "utf8"));
/** Everything a template says: its greeting, job, every skill and every routine. */
const wordsOf = (template) => [
  template.name,
  template.description,
  template.greeting,
  template.instructions,
  ...template.skills.flatMap((skill) => [skill.name, skill.description, skill.instructions]),
  ...template.routines.flatMap((routine) => [routine.name, routine.when, routine.what])
].join("\n");
const ownTables = (template) => (template.tables || []).filter((table) => typeof table === "object");
const appTablesOf = (apps) => apps.flatMap((key) => appTemplates.TEMPLATES.find((app) => app.key === key).tables);

for (const [slug, { apps, tables }] of Object.entries(KEPT_IN)) {
  test(`${slug} declares its app's tables it works in, and its own only beside them`, () => {
    const template = templateOf(slug);
    assert.deepEqual([template.appTemplate], apps, `${slug}: the app it comes with`);
    assert.deepEqual((template.tables || []).map((table) => (typeof table === "string" ? table : table.key)), tables);
  });

  test(`${slug} keeps the fields of its app's tables exactly as the app has them`, () => {
    const template = templateOf(slug);
    const theirs = appTablesOf(apps);
    const kept = ownTables(template).filter((own) => theirs.some((table) => table.key === own.key));
    assert.notEqual(kept.length, 0, `${slug}: works in its app's tables`);
    for (const own of kept) {
      const app = theirs.find((table) => table.key === own.key);
      assert.deepEqual(own.fields, app.fields.filter((field) => !field.formula && !field.rollup), `${slug}: ${own.key}'s fields, as its app has them`);
    }
  });

  test(`${slug} calls its app's tables by the names the home gives them`, () => {
    const template = templateOf(slug);
    const theirs = appTablesOf(apps);
    for (const own of ownTables(template).filter((table) => theirs.some((entry) => entry.key === table.key))) {
      assert.equal(own.label, tableName(own.key), `${slug}: ${own.key} by its name in the home`);
    }
  });

  test(`${slug}'s words name each of its tables by its name`, () => {
    const template = templateOf(slug);
    const words = wordsOf(template);
    for (const own of ownTables(template)) {
      assert.match(words, new RegExp(`\\b${own.label}\\b[^.\\n]{0,60}\\btables?\\b`, "u"), `${slug}: names the ${own.label} table`);
    }
  });
}

test("Restock and Par Level keep each item's supplier in one table of the same fields, whichever is added first", () => {
  const [restock, parLevel] = ["shop-stock-keeper", "stock-reorder-planner"].map((slug) => ownTables(templateOf(slug)).find((table) => table.key === "item_suppliers"));
  assert.deepEqual(restock, parLevel);
  assert.deepEqual(restock.fields.map((field) => [field.key, field.type, field.target ?? null, Boolean(field.required), Boolean(field.unique)]), [
    ["item", "link", "items", true, true],
    ["supplier", "link", "organisations", true, false],
    ["reorder_quantity", "number", null, false, false]
  ]);
});

test("Par Level reads the low items' suppliers in one read of Item suppliers, never an item at a time", () => {
  const parLevel = templateOf("stock-reorder-planner");
  const step = parLevel.skills.find((skill) => skill.name === "Reorder check").instructions.split("\n").find((line) => line.startsWith("2. "));
  assert.ok(step.includes("Then read those items' rows in the Item suppliers table in one read (data_query where item in [<their ids>]), never an item at a time."));
  const own = ownTables(parLevel).find((table) => table.key === "item_suppliers");
  const table = {
    id: "t_item_suppliers",
    key: own.key,
    label: own.label,
    obsolete: false,
    fields: own.fields.map((field) => ({ id: `f_${field.key}`, key: field.key, label: field.label, type: field.type, options: { required: field.required, target: field.target && `t_${field.target}` }, obsolete: false }))
  };
  assert.equal(wherePlan(table, "item in [12, 40, 41]").error, undefined);
});
