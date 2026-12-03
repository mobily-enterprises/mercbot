import assert from "node:assert/strict";
import test from "node:test";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { CATALOG, needsOf } from "../../packages/apps/src/server/tableCatalog.js";

// A record page's piece (`"type": "record"`, D-177) reads its record with the screen's own query of it when the screen
// has one (`{ "record": <its table>, "id": "=params.id" }`), so the page asks for the record once, not twice (the speed
// pass: a record read is one request and 7 statements on every open and after every change on the page).

/** A template's tables (its own and the shared ones it uses), as a home has them, by names. */
function tablesOf(template) {
  const shared = new Set();
  const add = (key) => {
    if (shared.has(key)) return;
    shared.add(key);
    needsOf(CATALOG.get(key)).forEach(add);
  };
  (template.uses || []).forEach(add);
  const own = [...[...shared].map((key) => CATALOG.get(key)), ...template.tables.filter((table) => !shared.has(table.key))];
  return own.map((table) => ({
    id: `t_${table.key}`,
    key: table.key,
    label: table.key,
    obsolete: false,
    fields: table.fields.map((field) => ({ id: `f_${table.key}_${field.key}`, key: field.key, label: field.key, type: field.type, options: { target: field.target && `t_${field.target}` }, obsolete: false }))
  }));
}

/** Each running screen's queries that read the same record of the same table, as "<template>.<screen>: <names>". */
function twiceRead() {
  const found = [];
  for (const template of __testables.TEMPLATES) {
    const { screens } = expandApp(template.definition, tablesOf(template));
    for (const [key, screen] of Object.entries(screens)) {
      const byRecord = Map.groupBy(Object.entries(screen.data || {}).filter(([, query]) => query?.record && query.id === "=params.id"), ([, query]) => query.record);
      for (const names of byRecord.values()) if (names.length > 1) found.push(`${template.key}.${key}: ${names.map(([name]) => name).join(", ")}`);
    }
  }
  return found;
}

test("every template's record page reads its record once, with the screen's own query of it when it has one", () => {
  assert.deepEqual(twiceRead(), []);
});

test("a record page's parts show the screen's own query of its record", () => {
  const hiring = __testables.TEMPLATES.find((template) => template.key === "hiring");
  const { screens } = expandApp(hiring.definition, tablesOf(hiring));
  const own = Object.entries(hiring.definition.screens.candidate.data).find(([, query]) => query.record === "candidates")[0];
  assert.deepEqual(Object.keys(screens.candidate.data).filter((name) => screens.candidate.data[name].record === "candidates"), [own]);
  assert.equal(screens.candidate.content.find((part) => part.type === "header").title.startsWith(`=data.${own}.`), true);
});
