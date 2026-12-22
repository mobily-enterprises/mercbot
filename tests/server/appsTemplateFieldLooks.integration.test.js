import assert from "node:assert/strict";
import test from "node:test";
import { __testables, useTemplate } from "../../packages/apps/src/server/templates.js";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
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
  context.after(() => TEMPLATES.splice(TEMPLATES.findIndex((entry) => entry.key === template.key), 1));
}

/** A home whose `jobs` table was made before its template decorated it: plain choices, no default, no reminder. */
async function oldJobs(context, slug) {
  const home = await appsHome(cleanupStack(context), { slug });
  const ctx = await asOwner(home);
  await home.apps.registry.createTable(ctx.actor, { key: "jobs", fields: [
    { key: "title", type: "text" },
    { key: "status", type: "choice", choices: ["To do", "Done"] },
    { key: "due", type: "datetime" },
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
