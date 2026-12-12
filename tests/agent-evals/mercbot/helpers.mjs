import { checkApp } from "../../../packages/apps/src/shared/check.js";
import { toNames } from "../../../packages/apps/src/shared/definitions.js";

// What the judges look at: the home's live apps and tables, each app's latest saved version,
// and whether that version passes the app's own save check.
export async function appsOf(ctx) {
  const rows = await ctx.knex("apps").where({ workspace_id: ctx.workspaceId }).orderBy("id");
  const tables = await ctx.apps.registry.loadTables(ctx.options);
  const result = [];
  for (const app of rows) {
    const version = await ctx.knex("app_versions").where({ app_id: app.id }).orderBy("id", "desc").first();
    // Saved definitions refer to tables and fields by id; the checker reads names, as the Builder writes them.
    const stored = typeof version?.definition === "string" ? JSON.parse(version.definition) : version?.definition;
    const definition = stored ? toNames(stored, tables) : null;
    result.push({ app, definition, errors: definition ? checkApp(definition, tables, { scripts: null }) : [{ message: "no version" }] });
  }
  return { apps: result, tables: tables.filter((table) => !table.obsolete) };
}

export const fieldsOf = (table) => table.fields.filter((field) => !field.obsolete);
export const json = (value) => JSON.stringify(value);
export function fail(message) { return { pass: false, notes: message }; }
export function pass(notes = "") { return { pass: true, notes }; }

// An app's parts by what they do, in its definition by names (D-177): a records piece, or a free part whose rows are a
// query of its screen, shows a table's records; each walked through every screen, its panes and dialogs included.
function eachPart(definition, visit) {
  for (const screen of Object.values(definition?.screens || {})) {
    const walk = (value) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (!value || typeof value !== "object") return;
      visit(value, screen);
      Object.values(value).forEach(walk);
    };
    walk(screen.content);
  }
}

/** The parts showing a table's records in order, each with the sort it lists them by ("-field" is newest first). */
export function recordLists(definition, tableKey) {
  const lists = [];
  eachPart(definition, (part, screen) => {
    if (part.type === "records" && part.from === tableKey) lists.push({ part, sort: part.kind === "feed" ? `-${part.time}` : part.sort });
    const query = typeof part.rows === "string" ? screen.data?.[/^=data\.(\w+)$/u.exec(part.rows)?.[1]] : null;
    if (part.type !== "records" && query?.from === tableKey) lists.push({ part, sort: query.sort });
  });
  return lists;
}

/** Whether people can add a record to a table: a records piece's Add (on unless `"add": false`), a form making one, or a create step. */
export function addsTo(definition, tableKey) {
  let adds = false;
  eachPart(definition, (part) => {
    if (part.type === "records" && part.from === tableKey && part.add !== false) adds = true;
    if (part.type === "form" && part.table === tableKey && part.record === undefined) adds = true;
    if (part.create?.table === tableKey) adds = true;
  });
  return adds;
}

// What a list shows of each row: its lines, chip and columns, never its form's fields, filter or sort.
const SHOWN = ["title", "supporting", "overline", "chip", "columns", "trailing", "text"];
/** Whether a list shows a field of each row. */
export const showsField = (part, key) => SHOWN.some((setting) => new RegExp(`\\brow\\.${key}\\b`, "u").test(json(part[setting] ?? "")));
