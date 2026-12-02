import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { CATALOG } from "../../packages/apps/src/server/tableCatalog.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// The Publishing desk (D-198, D-200): its rule and the scripts its screens and its bot call each pass their own tests in
// the sandbox, as saving runs them, and the scripts the app's bot may call are its tools.
const desk = () => __testables.TEMPLATES.find((template) => template.key === "content_calendar");
const shape = (key, label, fields) => ({
  id: `t_${key}`,
  key,
  label,
  obsolete: false,
  fields: fields.map((field) => ({
    id: `f_${key}_${field.key}`,
    key: field.key,
    label: field.label || field.key,
    type: field.type,
    options: { required: field.required, target: field.target && `t_${field.target}`, ...(field.formula ? { formula: field.formula } : {}), ...(field.rollup ? { rollup: field.rollup } : {}) },
    obsolete: false
  }))
});
const tables = () => [
  ...desk().tables.map((table) => shape(table.key, table.label, table.fields)),
  shape("graphics", CATALOG.get("graphics").label, CATALOG.get("graphics").fields)
];

test("each of the Publishing desk's scripts passes its own tests", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const failed = [];
  for (const script of desk().scripts) {
    for (const result of await runTests(script, tables())) if (!result.passed) failed.push([script.key, result.name, result.error ?? result.actual ?? result]);
  }
  assert.deepEqual(failed, []);
});

test("the app's bot may call what's due, each channel's week, how publishing went and a week's newsletter; only the last two write", () => {
  const tools = Object.fromEntries(desk().scripts.filter((script) => script.settings.tool).map((script) => [script.key, Boolean(script.settings.tool.writes)]));
  assert.deepEqual(tools, { channel_week: false, due_now: false, publish_result: true, newsletter_roundup: true });
});
