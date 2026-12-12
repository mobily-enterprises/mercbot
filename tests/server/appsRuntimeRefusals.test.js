import assert from "node:assert/strict";
import test from "node:test";
import { createRecordFiles } from "../../packages/apps/src/server/recordFiles.js";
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
/** The runtime of the app "Shop", whose one screen is `screen`, on `gate` (none of its own unless given); `apps` adds to its apps. */
const runtimeFor = (screen, { gate = {}, apps = {} } = {}) => createRuntime({
  apps: { get: async () => ({ app: { id: "a_1", slug: "shop", name: "Shop", kind: "app" }, version: { id: "v_1", draft: false }, definition: { home: "main", screens: { main: screen } }, tables: [items] }), ...apps },
  gate,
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
    const runtime = runtimeFor({ data: { byStatus: { from: "items", groupBy: "status" } }, content: [] }, { gate: { totalsListed: async () => { throw refusal; } } });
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

// An app whose table the Builder removed: a person pressing its form's button or another button, or moving a board's
// card, is told only the Builder can fix it, naming what to ask them to fix.
const gone = (screen) => runtimeFor(screen, { gate: { withTransaction: async (ctx, work) => work(null) } });
test("a form whose table was removed says to ask the Builder to fix the form", async () => {
  const runtime = gone({ content: [{ type: "form", table: "parcels", fields: ["name"], buttons: [{ type: "button", label: "Add", do: [{ create: { table: "parcels", values: "=form.values" } }] }] }] });
  await assert.rejects(runtime.action(ctx, { slug: "shop", version: "live", screen: "main", path: "content/0/buttons/0/do", values: { name: "Box" } }), {
    code: "apps_form_table_removed",
    message: "This form's table has been removed: ask the Builder to fix the form."
  });
});

test("a button whose table was removed says to ask the Builder to fix the button", async () => {
  const runtime = gone({ content: [{ type: "button", label: "Log", do: [{ create: { table: "parcels", values: { name: "Box" } } }] }] });
  await assert.rejects(runtime.action(ctx, { slug: "shop", version: "live", screen: "main", path: "content/0/do" }), {
    code: "apps_button_table_removed",
    message: "This button's table has been removed: ask the Builder to fix the button."
  });
});

test("a calendar whose table was removed names the calendar and says to ask the Builder to fix it", async () => {
  const runtime = gone({ data: { due: { from: "parcels" } }, content: [{ type: "calendar", rows: "=data.due", date: "on", title: "=row.name" }] });
  await assert.rejects(runtime.move(ctx, { slug: "shop", version: "live", screen: "main", path: "content/0", row: "1", to: 1 }), {
    code: "apps_form_table_removed",
    message: "This calendar's table has been removed: ask the Builder to fix it."
  });
});

test("a button asking a bot that no longer exists says to ask the Builder to fix the button", async () => {
  const runtime = runtimeFor({ content: [{ type: "button", label: "Ask", do: [{ askBot: { bot: "7", task: "Look" } }] }] }, { apps: { botOf: async () => null } });
  await assert.rejects(runtime.action(ctx, { slug: "shop", version: "live", screen: "main", path: "content/0/do" }), {
    code: "apps_bot_gone",
    message: "The bot this button asks no longer exists: ask the Builder to fix the button."
  });
});

test("adding a record's file before files are ready says to try again in a minute, and sets nothing", async () => {
  const notes = { id: "t_notes", key: "notes", label: "Notes", obsolete: false, fields: [{ id: "f_scan", key: "scan", label: "Scan", type: "file", options: {}, obsolete: false }] };
  const updated = [];
  const files = createRecordFiles({
    impl: () => null,
    homeOf: () => "1",
    tableFor: async () => ({ table: notes }),
    tableAs: async () => notes,
    get: async () => null,
    update: async (...args) => updated.push(args)
  });
  await assert.rejects(files.attach(ctx, "notes", "1", "scan", { source: "/tmp/scan.txt", name: "scan.txt", type: "text/plain" }), {
    statusCode: 503,
    code: "apps_files_unavailable",
    message: "Files can't be added right now: Mercbot is still starting. Try again in a minute."
  });
  assert.deepEqual(updated, [], "the record's field isn't set");
});

// A change already in (a picture cleared) never fails for the old file it leaves: before Database files is ready, as a
// server starts, the file stays there and the log says so.
test("removing a record's old file before files are ready keeps it, saying so in the log", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const files = createRecordFiles({ impl: () => null, homeOf: () => "1", tableFor: async () => null, tableAs: async () => null, get: async () => null, update: async () => null });
  assert.equal(await files.removeAll(ctx, ["/files/db/x.png"]), undefined);
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [["1 record file stays in Database files, which wasn't ready to remove it yet."]]);
});
