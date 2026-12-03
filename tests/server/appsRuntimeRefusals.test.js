import assert from "node:assert/strict";
import test from "node:test";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { GateError } from "../../packages/apps/src/server/validate.js";

// A button's refusals as the person reads them (D-35): the server refuses in their words, saying what to do, never in the
// Builder's (a definition's JSON).
const items = {
  id: "t_items",
  key: "items",
  label: "Items",
  obsolete: false,
  titleFieldId: "f_name",
  fields: [
    { id: "f_name", key: "name", label: "Name", type: "text", options: {}, obsolete: false },
    { id: "f_status", key: "status", label: "Status", type: "choice", options: { choices: ["Open", "Done"] }, obsolete: false }
  ]
};
const runtimeFor = (screen) => createRuntime({
  apps: { get: async () => ({ app: { id: "a_1", slug: "shop", name: "Shop", kind: "app" }, version: { id: "v_1", draft: false }, definition: { home: "main", screens: { main: screen } }, tables: [items] }) },
  gate: {},
  scripts: { functionsFor: async () => [] },
  practices: {}
});
const ctx = { options: {}, actor: { type: "person", id: "1", name: "Pat" } };

test("a button that would change a totals group's row is refused in the person's words, saying who can fix it", async () => {
  const runtime = runtimeFor({
    data: { groups: { from: "items", groupBy: "status" } },
    content: [{ type: "chips", rows: "=data.groups", label: "=row.label", do: [{ update: { record: "=row", set: { status: "Done" } } }] }]
  });
  const pressed = runtime.action(ctx, { slug: "shop", version: "live", screen: "main", path: "content/0/do", row: { key: "Open", label: "Open" } });
  await assert.rejects(pressed, {
    statusCode: 400,
    code: "apps_script_row_step",
    message: "That row is worked out, not a record of its own, so this button can't change it: ask the Builder to fix the button."
  });
});

// Totals worked out from too many records (periodTotals.js, calculatedTotals.js): only the Builder can narrow the screen's
// query, so a person viewing it is told to ask them; the Builder (a bot) still reads what to change.
test("totals too many to work out tell a person viewing the screen to ask the Builder, and the Builder what to filter", async () => {
  const tooMany = [
    new GateError(400, "These records span more than 4000 different days: filter them first, such as to the last few years.", { code: "apps_period_too_long", params: { days: 4000 } }),
    new GateError(400, "Total is calculated, so its sum is worked out from the records, and there are more than 5000: filter them first.", { code: "apps_calculated_totals_too_many", params: { field: "Total", max: 5000 } })
  ];
  for (const refusal of tooMany) {
    const runtime = createRuntime({
      apps: { get: async () => ({ app: { id: "a_1", slug: "shop", name: "Shop", kind: "app" }, version: { id: "v_1", draft: false }, definition: { home: "main", screens: { main: { data: { byStatus: { from: "items", groupBy: "status" } }, content: [] } } }, tables: [items] }) },
      gate: { totals: async () => { throw refusal; } },
      scripts: { functionsFor: async () => [] },
      practices: {}
    });
    const asked = { slug: "shop", version: "live", screen: "main", query: "byStatus" };
    await assert.rejects(runtime.query(ctx, asked), {
      statusCode: 400,
      code: refusal.code,
      message: "These totals cover too many records to work out here: ask the Builder to narrow them down."
    }, refusal.code);
    const builder = { ...ctx, actor: { type: "bot", id: "7", name: "Bea" } };
    await assert.rejects(runtime.query(builder, asked), { code: refusal.code, message: refusal.message }, `${refusal.code}, for the Builder`);
  }
});
