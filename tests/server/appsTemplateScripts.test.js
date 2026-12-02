import assert from "node:assert/strict";
import test from "node:test";
import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { CATALOG, needsOf } from "../../packages/apps/src/server/tableCatalog.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Every ready-made app's scripts (D-141) pass their own tests in the sandbox, as saving them into an installed app's draft
// runs them (D-139), against the template's tables and the shared tables it uses (D-130).
const shape = ({ key, label, fields }) => ({
  id: `t_${key}`,
  key,
  label: label || key,
  obsolete: false,
  fields: fields.map((field) => ({
    id: `f_${key}_${field.key}`,
    key: field.key,
    label: field.label || field.key,
    type: field.type,
    options: {
      required: field.required,
      choices: field.choices,
      target: field.target && `t_${field.target}`,
      ...(field.formula ? { formula: field.formula } : {}),
      ...(field.rollup ? { rollup: field.rollup } : {}),
      ...(field.options?.owner ? { owner: true } : {})
    },
    obsolete: false
  }))
});

/** A template's tables as an installed app has them: the shared ones it uses with what they link to, and its own. */
function tablesOf(template) {
  const shared = new Set();
  const add = (key) => {
    if (shared.has(key)) return;
    shared.add(key);
    needsOf(CATALOG.get(key)).forEach(add);
  };
  (template.uses || []).forEach(add);
  const whose = { key: "whose", type: "person", options: { owner: true } };
  const sharedTables = [...shared].map((key) => {
    const entry = CATALOG.get(key);
    const extra = template.tables.find((table) => table.key === key);
    return extra ? { ...entry, fields: [...entry.fields, ...extra.fields.filter((field) => !entry.fields.some((known) => known.key === field.key))] } : entry;
  });
  const own = template.tables.filter((table) => !shared.has(table.key)).map((table) => (table.personal ? { ...table, fields: [...table.fields, whose] } : table));
  return [...sharedTables, ...own].map(shape);
}

test("every template's scripts pass their own tests", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  // A formula function (Study's time_left) runs in QuickJS, as a live app's do (scripts.js).
  let quickjs = null;
  const ready = async () => (quickjs ||= await newQuickJSWASMModuleFromVariant(variant));
  const { runTests } = createScriptChecks({ pool, ready });
  const failed = [];
  for (const template of __testables.TEMPLATES.filter((entry) => entry.scripts?.length)) {
    const tables = tablesOf(template);
    for (const script of template.scripts) {
      for (const result of await runTests(script, tables)) {
        if (!result.passed) failed.push([template.key, script.key, result.name, result.error ?? result.actual ?? result]);
      }
    }
  }
  assert.deepEqual(failed, []);
});

// A store read gives one page, at most 100 rows, whatever limit it asks for: a script that needs all of something reads
// it page by page.
test("Budget's month has every spending category of a home with more than a hundred", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const budget = __testables.TEMPLATES.find((entry) => entry.key === "budget");
  const script = budget.scripts.find((entry) => entry.key === "month_categories");
  const names = Array.from({ length: 101 }, (_, index) => `Category ${String(index + 1).padStart(3, "0")}`);
  const results = await runTests({ ...script, tests: [{
    name: "101 categories",
    input: null,
    records: { budget_categories: names.map((name) => ({ name, kind: "Needs" })) },
    expect: names.map((name, index) => ({ id: String(index + 1), name, kind: "Needs", limit: 0, spent: 0 }))
  }] }, tablesOf(budget));
  assert.deepEqual(results.filter((result) => !result.passed).map((result) => [result.name, result.got?.length]), []);
});
