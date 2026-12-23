import { Environment } from "@mobily-enterprises/cel-js";
import { balanced } from "./where.js";
import { rowStepPlaces } from "./listParts.js";

// Removing a field from an app (D-35). Definitions are stored by ids, so every use of the field is
// found exactly. Columns, form fields and any part whose formulas use the field are removed; in a
// list's filter only the condition on that field goes (the list then shows more — reported as
// `widened`), and of a list ticked or switched by it only the tick or switch; sort, group and measure settings on it are
// dropped. Returns the new definition and what changed, by screen, in the order found.
const parser = new Environment({ unlistedVariablesAreDyn: true });

/** The formula without the conditions that use the field, or null when nothing is left. */
function withoutCondition(source, fieldId) {
  const expression = source.slice(1);
  if (!expression.includes(fieldId)) return source;
  let ast;
  try {
    ast = parser.parse(expression).ast;
  } catch {
    return null;
  }
  const text = (node) => balanced(expression, node.start, node.end);
  const keep = (node) => {
    if (!text(node).includes(fieldId)) return text(node);
    if (node.op === "&&" || node.op === "||") {
      const parts = node.args.map(keep).filter((part) => part !== null);
      if (!parts.length) return null;
      return parts.length === 1 ? parts[0] : `(${parts.join(` ${node.op} `)})`;
    }
    return null;
  };
  const result = keep(ast);
  return result === null ? null : `=${result}`;
}

const mentions = (value, fieldId) => typeof value === "string" && value.includes(fieldId);

/** Puts `value` at a part's place (["leading", "checkbox", "do"], ["trailing", "menu", "0", "do"]). */
function placeSteps(node, keys, value) {
  const holder = keys.slice(0, -1).reduce((inner, key) => inner?.[key], node);
  if (holder && typeof holder === "object") holder[keys.at(-1)] = value;
}

export function removeFieldFromApp(definition, fieldId) {
  const out = structuredClone(definition);
  const changes = [];
  const widened = [];
  for (const [screenKey, screen] of Object.entries(out.screens || {})) {
    const note = (kind, label) => changes.push({ screen: screenKey, kind, label });
    const droppedQueries = new Set();
    for (const [name, query] of Object.entries(screen.data || {})) {
      // How often (D-164) is worked out over its date field, as totals over their group: without it the query goes.
      if (query.groupBy === fieldId || query.every?.date === fieldId) {
        delete screen.data[name];
        droppedQueries.add(name);
        note("totals", name);
        continue;
      }
      if (mentions(query.where, fieldId)) {
        const next = withoutCondition(query.where, fieldId);
        if (next === null) {
          delete query.where;
        } else {
          query.where = next;
        }
        widened.push({ screen: screenKey, query: name });
        note("filter", name);
      }
      if (query.sort?.replace(/^-/u, "") === fieldId) {
        delete query.sort;
        note("sort", name);
      }
      for (const measure of ["sum", "avg"]) {
        if (query[measure] === fieldId) {
          delete query[measure];
          note("total", name);
        }
      }
      // Without its amount field, each record counts as one.
      if (query.every?.amount === fieldId) {
        delete query.every.amount;
        note("total", name);
      }
    }
    const usesDropped = (value) => typeof value === "string" && [...droppedQueries].some((name) => value.includes(`data.${name}`));
    const steps = (list) => (list || [])
      .map((step) => {
        const [kind] = Object.keys(step);
        const body = step[kind];
        for (const key of ["values", "set", "preset"]) {
          if (body && typeof body[key] === "object" && body[key] && fieldId in body[key]) delete body[key][fieldId];
        }
        return JSON.stringify(step).includes(fieldId) ? null : step;
      })
      .filter(Boolean);
    const nodes = (list, path) => (list || []).filter((node, index) => {
      // A list's, chips' or cards' steps on a row (its tick, its button and menu, its open; a swipe is below), a board's
      // card click and a record page's actions lose the field as a button's do does.
      for (const [place, placed] of rowStepPlaces(node)) {
        if (!place.startsWith("swipe/")) placeSteps(node, place.split("/"), steps(placed));
      }
      if (Array.isArray(node.onClick)) node.onClick = steps(node.onClick);
      for (const action of Array.isArray(node.actions) ? node.actions : []) {
        if (action && Array.isArray(action.do)) action.do = steps(action.do);
      }
      // A list's tick whose state still reads the field goes, and only it: the list's rows stay (D-35, amended 2026-12-12).
      const tick = node.type === "list" && node.leading?.checkbox ? JSON.stringify(node.leading) : "";
      if (mentions(tick, fieldId) || usesDropped(tick)) {
        delete node.leading;
        note("tick", `${node.type} at ${path}/${index}`);
      }
      // So does a list's switch whose state reads it: the row's end held only the switch, so `trailing` goes with it.
      const toggle = node.type === "list" && node.trailing?.switch ? JSON.stringify(node.trailing) : "";
      if (mentions(toggle, fieldId) || usesDropped(toggle)) {
        delete node.trailing;
        note("switch", `${node.type} at ${path}/${index}`);
      }
      const own = Object.entries(node).filter(
        ([key]) => !["content", "rowActions", "buttons", "tabs", "columns", "fields", "edit", "do", "onRowClick", "onClick", "onOpen", "onSubmit", "swipe",
          "onEnter", "onSave", "groupBy"].includes(key)
      );
      // Any other setting holding the field (a formula, or one inside a page's focus) takes its part.
      const shown = ([, value]) => (typeof value === "string" ? value : JSON.stringify(value ?? null));
      if (own.some((entry) => mentions(shown(entry), fieldId) || usesDropped(shown(entry)))) {
        note("part", `${node.type} at ${path}/${index}`);
        return false;
      }
      if (Array.isArray(node.columns)) {
        node.columns = node.columns.filter((column) => {
          if (Object.values(column).some((value) => mentions(value, fieldId))) {
            note("column", column.label || "");
            return false;
          }
          return true;
        });
      }
      if (Array.isArray(node.fields)) {
        node.fields = node.fields.filter((entry) => {
          const item = typeof entry === "string" ? { field: entry } : entry;
          if (item.field === fieldId || Object.values(item).some((value) => mentions(value, fieldId))) {
            note("form field", item.field === fieldId ? "" : item.field);
            return false;
          }
          return true;
        });
      }
      // A record page's Edit form (library.js) loses the field as a form does.
      if (Array.isArray(node.edit)) {
        node.edit = node.edit.filter((entry) => {
          const item = typeof entry === "string" ? { field: entry } : entry;
          if (!mentions(item?.field, fieldId) && !Object.values(item || {}).some((value) => mentions(value, fieldId))) return true;
          note("form field", item.field === fieldId ? "" : item.field);
          return false;
        });
      }
      // What a form sends on submit (D-137): a send that uses the field goes, the rest stay.
      if (Array.isArray(node.onSubmit)) {
        node.onSubmit = node.onSubmit.filter((send) => {
          if (!JSON.stringify(send ?? null).includes(fieldId)) return true;
          note("send", Object.keys(send || {})[0] ?? "");
          return false;
        });
      }
      if (node.do) node.do = steps(node.do);
      if (node.onRowClick) node.onRowClick = steps(node.onRowClick);
      // A list's headings on the field go, its rows stay (D-165). A swipe's and a quick-add box's steps that use the field
      // go whole, since a step left without it would do nothing: then the swipe goes, and the box with nothing to add.
      const without = (list) => list.filter((step) => !JSON.stringify(step).includes(fieldId));
      if (mentions(node.groupBy, fieldId)) {
        delete node.groupBy;
        note("headings", `${node.type} at ${path}/${index}`);
      }
      if (node.swipe && typeof node.swipe === "object") {
        for (const key of ["do", "undo"]) if (Array.isArray(node.swipe[key])) node.swipe[key] = without(node.swipe[key]);
        if (!node.swipe.do?.length) {
          delete node.swipe;
          note("swipe", `${node.type} at ${path}/${index}`);
        }
      }
      if (Array.isArray(node.onEnter)) node.onEnter = without(node.onEnter);
      if (node.onEnter && !node.onEnter.length) {
        // Its Enter would add nothing: a box bound to a screen value stays a plain box, any other goes.
        note(node.bind ? "quick add" : "part", `${node.type} at ${path}/${index}`);
        if (!node.bind) return false;
        delete node.onEnter;
        delete node.suggest;
      }
      // A box saving one stored value whose steps used only the field would save nothing: it goes (its value, which
      // shows the field, takes it with the rest of its settings above).
      if (Array.isArray(node.onSave)) node.onSave = without(node.onSave);
      if (node.onSave && !node.onSave.length) {
        note("part", `${node.type} at ${path}/${index}`);
        return false;
      }
      if (node.rowActions) node.rowActions = nodes(node.rowActions, `${path}/${index}/rowActions`);
      if (node.buttons) node.buttons = nodes(node.buttons, `${path}/${index}/buttons`);
      if (node.content) node.content = nodes(node.content, `${path}/${index}/content`);
      for (const [tabIndex, tab] of (node.tabs || []).entries()) {
        tab.content = nodes(tab.content, `${path}/${index}/tabs/${tabIndex}/content`);
      }
      return true;
    });
    screen.content = nodes(screen.content, "content");
  }
  // Visitor access lists lose the field too. A rows formula or an owner that used it is kept: it no
  // longer names a field, so visitors reach no records of that table (it fails closed).
  for (const rule of Object.values(out.public?.tables || {})) {
    for (const list of ["read", "write"]) {
      if (Array.isArray(rule?.[list])) rule[list] = rule[list].filter((id) => id !== fieldId);
    }
  }
  return { definition: out, changes, widened };
}

/**
 * Each screen of an app by the name people know it by, for what removing a field changes (FieldRemoval.vue): its
 * navigation label, else its own title when that's plain words, else its key as words ("deal_page" → "Deal page").
 */
export function screenNames(definition) {
  const labels = new Map((definition?.navigation?.items || []).filter((item) => item?.screen && typeof item.label === "string").map((item) => [item.screen, item.label]));
  const words = (key) => key.replace(/_+/gu, " ").replace(/^./u, (letter) => letter.toUpperCase());
  return Object.fromEntries(Object.entries(definition?.screens || {}).map(([key, screen]) => {
    const title = typeof screen?.title === "string" && !screen.title.startsWith("=") ? screen.title : "";
    return [key, labels.get(key) || title || words(key)];
  }));
}

/** Pure helpers and data the tests reach directly (rule 64). */
export const __testables = Object.freeze({ withoutCondition });
