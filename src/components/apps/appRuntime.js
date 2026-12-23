import { computed, getCurrentScope, onScopeDispose, reactive, ref, watch } from "vue";
import { EVERY_GROUPS, FIELD_REFERENCE, ME, TOTALS_GROUPS, celSchema, evaluateFormula, formatMoney, formulaRecord, moneyPrefix, fromScript, homeDay, isFormula, pickedAnswer, plainValue, refersToRemovedField, sameState, showValue as showSharedValue, fieldAsShown, stateHolds, stateStart, stateType } from "@local/apps/shared";
import { APP_ICON_NAMES } from "@local/apps/shared/appIcons";
import { appGlyph } from "./appGlyph.js";
import { appsApi, errorText } from "./appsApi.js";
import { openingDays } from "./partDays.js";
import { heardOnThisPage } from "./useLiveData.js";

// The browser side of an app screen (D-35): page values, query results, formulas and buttons.
// Formulas are evaluated here only to show things; every query and button runs on the server
// from the stored app, so nothing here can change what an app is allowed to do.

/** The picture an app, a view or a template wears on its tile (appGlyph.js, kept apart for the first load). */
export { appGlyph };

/**
 * The icons a screen's parts (buttons, inputs, navigation) may name: every app icon by its own picture (D-307), and the
 * platform's part icons, which keep their own where the two share a name.
 */
export const ICON_PATHS = {
  ...Object.fromEntries(APP_ICON_NAMES.map((name) => [name, appGlyph(name)])),
  search: "$search",
  edit: "$edit",
  back: "$arrowBack",
  save: "$save",
  add: "$add",
  open: "$openInNew",
  check: "$check",
  // An app's "close" is an action (Remove, Cancel, Decline, Put it away): Material's filled cancel, a cross in a disc, so
  // it is told apart from the plain cross of a dialog's or the app's own Close (the shell's $close).
  close: appGlyph("close"),
  person: "$person",
  mail: "$mail",
  phone: "$call",
  calendar: "$calendar",
  // A week (a calendar's Week beside its Month): Material's week view.
  week: appGlyph("calendarViewWeek"),
  chart: "$barChart",
  star: "$star",
  cart: appGlyph("shoppingCart"),
  box: appGlyph("inventory2"),
  shop: appGlyph("storefront"),
  tag: appGlyph("sell"),
  kitchen: appGlyph("kitchen"),
  hourglass: appGlyph("hourglassTop"),
  done: "$checkCircle",
  unlock: "$lockOpenRight",
  lock: "$lock",
  apps: "$gridView",
  // What a finished screen draws beside its values and in its notices: a field's icon by its type, a chip's by its
  // tone, a notice's by its tone.
  money: appGlyph("payments"),
  clock: appGlyph("schedule"),
  place: appGlyph("locationOn"),
  notes: appGlyph("editNote"),
  document: appGlyph("description"),
  picture: appGlyph("photoCamera"),
  alert: appGlyph("notificationImportant"),
  idea: appGlyph("lightbulb")
};

/**
 * What a screen's box sending what was typed (a quick add, a box saving one stored value) is drawn with, Material 3's
 * outlined text field: its `hint` the helper text under it, its `suffix` the unit after the value, and the words of a
 * value the server refused (`problem`) under it in the hint's place.
 */
export const sendingBox = (node, problem) => ({
  hint: node.hint || undefined,
  persistentHint: Boolean(node.hint),
  suffix: node.suffix || undefined,
  // A money box shows the home's currency sign before the amount typed ("€"); none while the home has no currency.
  prefix: (node.inputType === "money" && moneyPrefix()) || undefined,
  density: "comfortable",
  variant: "outlined",
  hideDetails: !node.hint && !problem,
  errorMessages: problem || undefined,
  autocomplete: "off",
  enterkeyhint: "done",
  class: "app-input"
});

/** A query's rows or record named whole ("=data.<query>"). */
const DATA_REFERENCE = /^=data\.(\w+)$/u;

/**
 * The record a setting reading one field of a query's record ("=data.<query>.<field>") reads, with its query's name and
 * table; null for any other setting.
 */
export function recordSource(runtime, setting) {
  const name = /^=data\.(\w+)\.\w+$/u.exec(String(setting || ""))?.[1];
  return name ? { record: runtime.data[name], table: runtime.queryTable(name), name } : null;
}

// Field references, removed fields, formula records and how values show are shared with the server,
// which shows a tried draft so (trial.js).
export { FIELD_REFERENCE, formulaRecord, refersToRemovedField };

// A day ("2026-11-30") as the person's own locale writes it ("30 Nov 2026", "11/30/2026" medium), never as stored. The
// stored day has no moment: it is read as a UTC date and written in UTC, so no time zone moves it.
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;
export const isDay = (text) => typeof text === "string" && DAY.test(text) && !Number.isNaN(new Date(`${text}T00:00:00Z`).getTime());
export const dayText = (text) => new Date(`${text}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC", dateStyle: "medium" });

/** How a plain field value is shown, by type, as the shared words have it, with a date in the person's locale. */
export const showValue = (field, value) => (fieldAsShown(field)?.type === "date" && isDay(value) ? dayText(value) : showSharedValue(field, value));
/**
 * A title or subtitle that reads one field of a query's record ("=data.<query>.<field>") as that field shows it: a link
 * by the linked record's name, a date in words. Null for anything else, which the formula says itself.
 */
export function shownField(runtime, setting) {
  const match = /^=data\.(\w+)\.(\w+)$/u.exec(String(setting ?? ""));
  const record = match && runtime.data?.[match[1]];
  const field = record && runtime.queryTable(match[1])?.fields.find((entry) => entry.key === match[2]);
  if (!field) return null;
  const value = record[field.key];
  return value === undefined || value === null || value === "" ? "" : showValue(field, value);
}

/**
 * A tinted part's tone (focus, notice, callout): its `tone`, a word or a formula giving one, when it's one of `tones`;
 * primary for none or any other (a chip's colour names).
 * @param {import("../../types.js").ScreenRuntime} runtime
 * @param {{ tone?: unknown }} node
 * @param {object} scope
 * @param {string[]} tones
 */
export function partTone(runtime, node, scope, tones) {
  const given = node.tone === undefined ? "primary" : runtime.evaluate(node.tone, scope);
  return tones.includes(given) ? given : "primary";
}

/**
 * What a part of a grouped query says when its answer was `capped` (D-164, amended 2026-12-12): how often's soonest
 * groups, a period's newest, else the largest are shown, never silently only some.
 */
export const cappedText = (query) =>
  query?.every ? `There are more. Only the ${EVERY_GROUPS} soonest are shown.` : `There are more. Only the ${TOTALS_GROUPS} ${query?.by ? "newest" : "largest"} are shown.`;

// A totals group's name: a link group's title, else the key shown by the field's type.
export const groupLabel = (field, item) => item.label ?? (item.key === null || item.key === undefined || item.key === "" ? "(none)" : field?.type === "link" ? `#${item.key}` : showValue(field, item.key));

// The points of a chart part from a totals query's rows: a label, the plotted value (money in
// units) and its text. A line runs in key order (dates ascending); a pie keeps seven slices and
// folds the rest into "Other" so its eight colours never repeat.
export function chartData({ kind = "bar", rows = [], field = null, measureField = null, measure = "count" }) {
  const money = measure === "total" && measureField?.type === "money";
  const text = (value) => (money ? formatMoney(value) : Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100));
  let items = rows.map((item) => ({ key: item.key, label: groupLabel(field, item), raw: measure === "total" ? Number(item.total ?? 0) : Number(item.count ?? 0) }));
  if (kind === "line") items = [...items].sort((a, b) => (a.key === null) - (b.key === null) || String(a.key).localeCompare(String(b.key), undefined, { numeric: true }));
  if (kind === "pie" && items.length > 8) items = [...items.slice(0, 7), { key: "other", label: "Other", raw: items.slice(7).reduce((sum, item) => sum + item.raw, 0) }];
  return {
    points: items.map((item) => ({ label: item.label, value: money ? item.raw / 100 : item.raw, text: text(item.raw) })),
    format: (value) => (money ? formatMoney(Math.round(value * 100)) : String(value))
  };
}

/**
 * The snackbar's Undo after a button put records away (D-232): a removal that can be brought back asks nothing first,
 * and Undo brings each record back, then every screen on the page reads their tables again. Null when the button
 * removed none (a draft's practice copy names none: its records aren't the live ones).
 * @returns {{ label: string, run: () => Promise<void> } | null}
 */
export function removalUndo(result, { tableNamed }) {
  const removed = result?.removed || [];
  if (!removed.length) return null;
  return {
    label: "Undo",
    run: async () => {
      for (const { table, id } of removed) await appsApi.restoreRecord(table, id);
      heardOnThisPage([...new Set(removed.map(({ table }) => tableNamed(table)?.id).filter(Boolean))]);
    }
  };
}

/**
 * A button's effects as the screen carries them out (AppFrame.vue): a refusal its script marked (`keepDialog`,
 * runtime.js) keeps the button's dialog open with what was typed, its closeDialog left out, and `refused` says its words
 * are a failure's (they stay as long, in the error colour).
 * @param {{ effects?: object[] }} result
 * @returns {{ effects: object[], refused: boolean }}
 */
export function carriedEffects(result) {
  const all = result?.effects || [];
  const refused = all.some((effect) => effect?.keepDialog === true);
  return { effects: all.filter((effect) => !effect?.keepDialog && !(refused && effect?.closeDialog)), refused };
}

// What a preview's button didn't do, for the snackbar, or "" when there's nothing to say. A draft's
// practice data (D-71) saves for real, but nothing leaves the app, so it says what the live app would
// have sent; an app without a draft to preview saves nothing at all.
export function previewNotice(result) {
  if (result.dryRun) {
    const would = [
      ...(result.wouldWrite?.length ? [`would save ${result.wouldWrite.length} change${result.wouldWrite.length === 1 ? "" : "s"}`] : []),
      ...(result.wouldSend || []).map((entry) => `would ask ${entry.bot}`)
    ];
    return `Preview: nothing was saved or sent${would.length ? ` (${would.join(", ")})` : ""}.`;
  }
  const unsent = [
    ...(result.practice?.wouldSend || []).map((entry) => `ask ${entry.bot}`),
    ...(result.practice?.simulated || []).map((entry) =>
      entry.connected
        ? `use ${entry.connected.app} (${entry.connected.action})`
        : entry.ai
          ? entry.ai.bot ? `ask ${entry.ai.bot} about ${entry.ai.items} item${entry.ai.items === 1 ? "" : "s"}` : "make a picture"
          : entry.docs
            ? `make the document ${entry.docs.pdf}`
            : entry.sent
              ? entry.sent.kind === "email" ? "send an email" : "notify members"
              : `call ${entry.web?.url}`)
  ];
  return unsent.length ? `Practice data: nothing was sent. Once published, this would ${unsent.join(" and ")}.` : "";
}

/**
 * Why a list part shows no rows, from its query's `attention`: its table is private (D-138), its read failed, or it uses
 * a removed field; null when none of these.
 * @param {boolean | "private" | "failed" | undefined} attention
 */
export function listProblem(attention) {
  if (attention === "private") return { icon: "$lock", text: "This list isn't available to you: its table is private." };
  if (attention === "failed") return { icon: "$warning", text: "This list couldn't load. Try again in a moment." };
  if (attention) return { icon: "$warning", text: "This list needs attention: it uses a field that has been removed. Ask the Builder to tidy it." };
  return null;
}

/**
 * What a screen says over its parts when a record it shows couldn't be read, so its fields and headings, which would
 * show "Not set" and "—", come with the reason: the record's table is private (D-138), or its read failed, with Try again
 * (`retry`: the queries to read again). One notice for each reason, failed first. A record an edit form shows is the
 * form's to say, in its place (AppForm), so it isn't said twice.
 * @param {any} screen the screen's definition
 * @param {Record<string, unknown>} attention the screen's queries' attention
 * @returns {{ text: string, retry: string[] }[]}
 */
export function recordTrouble(screen, attention) {
  const formShows = new Set();
  const walk = (value) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      const name = value.type === "form" ? DATA_REFERENCE.exec(String(value.record || ""))?.[1] : null;
      if (name) formShows.add(name);
      Object.values(value).forEach(walk);
    }
  };
  walk(screen);
  const records = Object.entries(screen?.data || {}).filter(([name, query]) => query?.record && !formShows.has(name)).map(([name]) => name);
  const failed = records.filter((name) => attention?.[name] === "failed");
  const hidden = records.filter((name) => attention?.[name] === "private");
  return [
    ...(failed.length ? [{ text: "This record couldn't load.", retry: failed }] : []),
    ...(hidden.length ? [{ text: "This record isn't available to you: its table is private.", retry: [] }] : [])
  ];
}

/**
 * Why a part fed by query `name` shows nothing (D-220): the server's own words when it refused the read (a 4xx with a
 * message, such as totals over too many records), else listProblem's; null when it read fine.
 * @param {any} runtime the screen's
 * @param {string} name the part's query
 */
export function readProblem(runtime, name) {
  const said = runtime.refusals?.[name];
  return said ? { icon: "$warning", text: said } : listProblem(runtime.attention?.[name]);
}

/**
 * What an empty list part says (D-167): why it can't show (readProblem), else that nothing matches the screen's search
 * or filters with Clear filters (`clear`), else the part's own `empty` words.
 * @param {any} runtime the screen's
 * @param {string} name the part's query
 * @param {string | undefined} empty the part's own words
 */
export function emptyOf(runtime, name, empty) {
  const problem = readProblem(runtime, name);
  if (problem) return problem;
  if (runtime.filtering(name).length) return { icon: "$searchOff", text: "Nothing matches these filters.", clear: true };
  return { icon: "$inbox", text: empty || "Nothing here yet." };
}

// When something happened, and who did it ("Otto (bot)"), as the Apps screens show them.
export const whenText = (at) => (at ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
export const actorName = (actor, fallback = "Someone") => (actor?.type === "bot" ? `${actor.name} (bot)` : actor?.name || fallback);

/**
 * Who made a change, as a record's history and the Activity say it: a script's by the person it ran for, with its app
 * said after what they did (`through`: "Pat added it (through Shopping)"), or by its app when it ran for no one
 * ("Shopping's job"), never by the script; anyone else as actorName says them. The server names the person and the app
 * on the change's `via` (auditReads.js namedVias).
 * @param {{ actor?: { type?: string, name?: string }, via?: { personName?: string, appName?: string | null } }} event
 */
export function changedBy(event) {
  if (event?.actor?.type !== "script") return { who: actorName(event?.actor), through: "" };
  const app = event.via?.appName;
  return event.via?.personName ? { who: event.via.personName, through: ` (through ${app || "an app"})` } : { who: `${app || "An app"}'s job`, through: "" };
}

// A field's type in words, as a table's Fields list names it (never the type's stored code), shared with a bot's card
// (shared/fieldTypes.js).
export { FIELD_TYPE_WORDS } from "@local/apps/shared";

// A script's kind, as an app's Logic tab and the home's Scripts tab name it.
export const SCRIPT_KIND = Object.freeze({ action: "Button", source: "Screen data", rule: "Rule on saving", function: "Formula function", job: "Job" });

// An app screen's address: `<base>/<screen>/<first parameter>`, other parameters as query values.
export function screenParams(screens, key, pathParts, query) {
  const names = Object.keys(screens?.[key]?.params || {});
  return Object.fromEntries(names.map((name, index) => [name, String(index === 0 ? (pathParts[1] ?? "") : (query[name] ?? ""))]));
}
export function screenLocation(screens, base, key, params = {}) {
  const names = Object.keys(screens?.[key]?.params || {});
  const path = `${base}/${key}${names[0] && params[names[0]] ? `/${encodeURIComponent(params[names[0]])}` : ""}`;
  return { path, query: Object.fromEntries(names.slice(1).filter((name) => params[name]).map((name) => [name, params[name]])) };
}

/**
 * The queries of a screen that only calendars and timelines read (each one's `rows`, and nothing else of the screen
 * names it), each with the days its parts open on, by the fields they place records by (partDays.js openingDays).
 */
export function windowedQueries(screen, today = homeDay(new Date().toISOString())) {
  const parts = new Map();
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    const name = ["calendar", "timeline"].includes(value.type) ? DATA_REFERENCE.exec(String(value.rows ?? ""))?.[1] : null;
    if (name) parts.set(name, [...(parts.get(name) || []), value]);
    Object.values(value).forEach(walk);
  };
  const { data: _queries, ...rest } = screen || {};
  walk(rest);
  const text = JSON.stringify(rest);
  const windows = {};
  for (const [name, nodes] of parts) {
    if ((text.match(new RegExp(`\\bdata\\.${name}\\b`, "gu")) || []).length !== nodes.length) continue;
    windows[name] = {};
    for (const node of nodes) {
      const { fields, from, to } = openingDays(node, today);
      windows[name][JSON.stringify(fields)] = { ...fields, from, to };
    }
  }
  return windows;
}

/** A value the screen was left with, when it is still of its declared type (D-292); else null, and it starts afresh. */
function keptValue(def, value) {
  return stateHolds(def, value) ? value : null;
}

/**
 * One app screen as it runs (D-35): its state, data, dialogs, formulas and buttons. `api` runs the
 * screen's queries and buttons: the signed-in routes, or a public app's, where formulas can also
 * read `visitor` (signedIn, email). `functions` are the app's script functions for formulas
 * (scriptFunctions.js), or null.
 * @param {object} options
 * @param {Array<Record<string, any>>} options.tables The home's tables the screen reads.
 * @param {(result: Record<string, any>) => void} options.onEffects Carries out what a button asks for after it ran.
 * @param {(error: unknown) => void} options.onError Explains a query or button that failed.
 * @param {typeof appsApi | Record<string, any>} [options.api]
 * @param {Record<string, any> | null} [options.screens] The app's screens, where a copy of a view is drawn from.
 * @param {{ id: string, name: string } | null} [options.me] The member using it, as formulas read `me`.
 * @param {Array<{ id: string, name: string }>} [options.people] The home's people, for person fields.
 * @param {boolean} [options.readOnly] A view's screen, which only shows: its cards don't move.
 * @param {Record<string, any> | null} [options.values] The screen's own values as the person left it, when they return to
 *   it (D-292): each one the screen still declares, of its type, starts there; the rest start as the screen says.
 */
export function createScreenRuntime({
  slug, version, tables, screen, screens = null, screenKey, params, onEffects, onError, api = appsApi, visitor = null, functions = null, me = null, people = [],
  readOnly = false, values: leftWith = null
}) {
  const state = reactive({});
  const startOf = stateStart;
  for (const [name, def] of Object.entries(screen.state || {})) state[name] = keptValue(def, leftWith?.[name]) ?? startOf(def);
  const data = reactive({});
  const attention = reactive({});
  // A read the server refused, in its own words (D-220, readProblem): "" for any other answer or failure.
  const refusals = reactive({});
  const loading = reactive(new Set(Object.keys(screen.data || {})));
  const grandTotals = reactive({});
  const busy = ref(false);
  const dialogs = reactive({});
  // The row each dialog was opened with (D-334, `{ "openDialog": { "key", "row": "=row" } }`), as the screen's rows come,
  // by the dialog's place in `dialogs`; null for one opened by its key alone.
  const dialogRows = reactive({});
  // The screen's forms as they are now, typed but unsaved text included, by path: what the app's chat sends its bot
  // with each message (D-147, appSnapshot.js). Each AppForm keeps its own entry while it's shown.
  const forms = new Map();

  const tableNamed = (name) => tables.find((table) => table.key === name);
  const queryTable = (name) => tableNamed(screen.data?.[name]?.record || screen.data?.[name]?.from);
  const referenced = (reference) => DATA_REFERENCE.exec(String(reference || ""))?.[1];

  const baseVariables = () => {
    const variables = {
      state: Object.fromEntries(Object.entries(screen.state || {}).map(([name, def]) => [name, stateType(def)])),
      params: Object.fromEntries(Object.keys(screen.params || {}).map((name) => [name, "string"])),
      data: {},
      ...(visitor ? { visitor: { signedIn: "bool", email: "string" } } : me ? { me: ME } : {})
    };
    for (const [name, query] of Object.entries(screen.data || {})) {
      const table = queryTable(name);
      variables.data[name] = fromScript(query) ? "dyn" : query.record && table ? celSchema(table) : "list";
    }
    return variables;
  };
  const variables = baseVariables();

  // The screen's records as formulas see them, built once each time its data changes, not again for every formula a part
  // shows: a list's rows each showing a formula built every record of the screen again for each one.
  const dataValues = computed(() => {
    const built = {};
    for (const [name, query] of Object.entries(screen.data || {})) {
      const table = queryTable(name);
      // A script's data is shown as it came: a list or one object; a totals query's groups ({ key, label, count, total })
      // too, as the server's screen tests read them (trial.js): they are no table's records.
      if (fromScript(query)) built[name] = data[name] ?? null;
      else if (query.groupBy) built[name] = data[name] || [];
      else built[name] = query.record ? formulaRecord(table, data[name]) : (data[name] || []).map((record) => formulaRecord(table, record));
    }
    return built;
  });
  // The screen's values as formulas read them, as the server's do (runtime.js pageValues): one not of its declared type (a
  // cleared number box's null) reads as where the screen starts, though the part keeps it as it is.
  const stateValues = computed(() => Object.fromEntries(Object.entries(state).map(([name, value]) => {
    const def = screen.state?.[name];
    return [name, !def || stateHolds(def, value) ? value : startOf(def)];
  })));
  function values(extra = {}) {
    return { state: stateValues.value, params: { ...params }, data: dataValues.value, ...(visitor ? { visitor } : me ? { me } : {}), ...extra };
  }

  // scope = { variables, values } added by a table row or a form.
  function evaluate(setting, scope = {}) {
    if (!isFormula(setting)) return setting;
    if (refersToRemovedField(setting)) return undefined;
    try {
      return plainValue(evaluateFormula({ ...variables, ...scope.variables }, setting, values(scope.values), functions));
    } catch {
      return undefined;
    }
  }

  function rowScope(rowsReference, record) {
    const name = referenced(rowsReference);
    // A totals query's rows are its groups, { key, count, label }, not its table's records (D-196, D-198).
    const table = screen.data?.[name]?.groupBy ? null : queryTable(name);
    if (!table) return { variables: { row: "map" }, values: { row: record || {} }, record, table: null };
    return { variables: { row: celSchema(table) }, values: { row: formulaRecord(table, record) }, record, table };
  }

  /** Opens dialog `key`, with the row a button's steps opened it with (`row`, a record as the screen's rows come) or none. */
  function openDialog(key, row = null) {
    dialogRows[`dialog:${key}`] = row;
    dialogs[`dialog:${key}`] = true;
  }

  // stop() ends the screen's reads once the page no longer needs them: one still on its way is dropped, unanswered,
  // and none starts after. A draft's preview stops them before Reset or Publish clears the practice copy they read
  // (D-71), which a read caught in between would answer with an error. A view on the screen stops with `signal`.
  const reading = new AbortController();
  const stop = () => reading.abort();

  // A list's page, sort and search, as the person set them; `total` is how many records the list has in all, and
  // `capped` whether a grouped query (how often, totals) had more groups than its answer holds (D-164, cappedText). `more`
  // is how many pages after `page` a list part shows too, added by its Show more (`showMore`), and `extending` whether
  // one is on its way.
  const lists = reactive({});
  const listOf = (name) => (lists[name] ||= { page: 1, more: 0, extending: false, sort: "", search: "", total: null, capped: false });
  // The days each calendar and timeline shows (D-140), by query and by the fields it places records by: a query only
  // such parts read is read for those days (`windows`), so they place the records of their days, not the query's first
  // page. Each starts at the days it opens on; a query anything else reads too is read whole.
  const windows = windowedQueries(screen);
  const ask = (name, list, page, pages = 1) => api.query(
    slug,
    {
      version, screen: screenKey, query: name, state: { ...state }, params, page, sort: list.sort, search: list.search,
      ...(pages > 1 ? { pages } : {}),
      ...(windows[name] ? { windows: Object.values(windows[name]) } : {})
    },
    { signal: reading.signal }
  );
  // Records shown once only, as a page read later may hold one the page before held too (a record added meanwhile).
  const joined = (pages) => {
    const seen = new Set();
    return pages.flat().filter((record) => {
      const key = record?.id;
      if (key === undefined || key === null) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  // `quiet` keeps what's shown until the new answer arrives, and through a failed try: a live update. Reads of one query
  // can overlap (a screen value's change, a write's quiet read, a live update): only the last one started shows, so an
  // older answer arriving later never brings back what was before (the record picked before, a list before a write).
  const latest = {};
  // A list picked from a script query's answer (`{ of, pick }`) is never asked for apart: it is read with that query, so
  // a screen showing several lists of one script runs it once (Kitchen's things, Use first and the line saying there's
  // more). `sourceOf` is the query a list picks from, or null; `picksOf` the lists picked from a query.
  const sourceOf = (name) => (screen.data?.[name]?.of !== undefined && screen.data[name].script === undefined ? screen.data[name].of : null);
  const picksOf = (name) => Object.keys(screen.data || {}).filter((key) => sourceOf(key) === name);
  // `failed` is told a quiet read's failure, when it is still the last read of its query (browse and showDays undo
  // what they changed, and say it).
  async function load(name, { quiet = false, failed = null } = {}) {
    if (reading.signal.aborted) return;
    if (sourceOf(name) !== null) return load(sourceOf(name), { quiet, failed });
    const turn = (latest[name] = (latest[name] || 0) + 1);
    // A single record whose id is empty (a dialog's, before a tap picks one) is no record: nothing is asked, as the
    // server would answer none. An id the browser can't work out is asked for.
    const query = screen.data?.[name];
    if (query?.record && isFormula(query.id) && ["", null].includes(evaluate(query.id))) {
      attention[name] = false;
      data[name] = null;
      loading.delete(name);
      return;
    }
    const picks = picksOf(name);
    if (!quiet) [name, ...picks].forEach((each) => loading.add(each));
    const list = listOf(name);
    try {
      // A list showing more than its first page reads the pages it shows again, so none goes from view: in one read, of
      // at most 200 records, and the pages past those in the next.
      const answers = [];
      for (let page = list.page, left = list.more + 1; left > 0;) {
        const answer = await ask(name, list, page, left);
        if (latest[name] !== turn) return;
        answers.push(answer);
        const span = Number.isInteger(answer.page?.pages) && answer.page.pages > 0 ? answer.page.pages : 1;
        if (!Array.isArray(answer.records) || answer.records.length < (answer.page?.size ?? Infinity) * span) break;
        page += span;
        left -= span;
      }
      const [result, ...later] = answers;
      attention[name] = Boolean(result.needsAttention);
      refusals[name] = "";
      data[name] = "record" in result ? result.record : result.totals || (later.length ? joined([result, ...later].map((each) => each.records || [])) : result.records || []);
      list.total = Number.isInteger(result.total) ? result.total : null;
      list.capped = result.capped === true;
      grandTotals[name] = result.grandTotal || null;
      for (const pick of picks) {
        const picked = pickedAnswer(data[name], screen.data[pick].pick);
        [attention[pick], refusals[pick]] = [attention[name], ""];
        data[pick] = "record" in picked ? picked.record : picked.records;
      }
    } catch (error) {
      if (quiet && failed && !reading.signal.aborted && latest[name] === turn) failed(error);
      if (!quiet && !reading.signal.aborted && latest[name] === turn) {
        // A private table's records (D-138) aren't the person's to see: the list says so, rather than "needs attention";
        // a read that failed (the server, the connection) says it couldn't load.
        attention[name] = error?.status === 403 ? "private" : "failed";
        // A refusal (a 4xx but a private table's) is said in the server's words; a failure on its side never is.
        refusals[name] = attention[name] === "failed" && error?.status >= 400 && error.status < 500 ? errorText(error, "") : "";
        data[name] = screen.data[name]?.record ? null : [];
        for (const pick of picks) [attention[pick], refusals[pick], data[pick]] = [attention[name], refusals[name], []];
      }
    } finally {
      if (latest[name] === turn) [name, ...picks].forEach((each) => loading.delete(each));
    }
  }
  const loadAll = (options) => Promise.all(Object.keys(screen.data || {}).filter((name) => sourceOf(name) === null).map((name) => load(name, options)));

  // Tables changed (by id): the queries that read them, or a table they link to, run again quietly.
  function reloadChanged(tableIds) {
    const changed = new Set(tableIds);
    const reads = (table) => table && (changed.has(table.id) || table.fields.some((field) => field.type === "link" && changed.has(field.options?.target)));
    return Promise.all(Object.keys(screen.data || {}).filter((name) => reads(queryTable(name))).map((name) => load(name, { quiet: true })));
  }

  /**
   * Changes a list's page, sort or search (a new sort or search starts again at page 1) and reads it again. A read that
   * fails is said, and the list goes back to the page, sort and search it shows.
   */
  function browse(name, change) {
    const list = listOf(name);
    const { page, sort, search, more } = list;
    Object.assign(list, change, "page" in change ? {} : { page: 1 }, { more: 0 });
    return load(name, { quiet: true, failed: (error) => {
      Object.assign(list, { page, sort, search, more });
      onError(error);
    } });
  }

  /**
   * A list part's Show more: reads the page after those shown and adds its records at the end, so a long list is never
   * cut at its query's page without a way on. A read of the list started meanwhile answers instead, with what it read.
   */
  async function showMore(name) {
    const list = listOf(name);
    const shown = Array.isArray(data[name]) ? data[name].length : 0;
    if (list.extending || !(Number.isInteger(list.total) && list.total > shown) || reading.signal.aborted) return;
    const turn = (latest[name] = (latest[name] || 0) + 1);
    list.extending = true;
    try {
      const result = await ask(name, list, list.page + list.more + 1);
      if (latest[name] !== turn) return;
      data[name] = joined([data[name] || [], result.records || []]);
      list.more += 1;
      list.total = Number.isInteger(result.total) ? result.total : list.total;
    } catch (error) {
      if (!reading.signal.aborted && latest[name] === turn) onError(error);
    } finally {
      list.extending = false;
    }
  }

  /**
   * A calendar or timeline showing other days (`from` to `to`, YYYY-MM-DD) for its query, placing records by `fields`
   * ({ date } or { start, end }): its query is read again for them, unless the days it read already hold them.
   */
  function showDays(name, fields, from, to) {
    const shown = windows[name];
    if (!shown || reading.signal.aborted) return null;
    const key = JSON.stringify(fields);
    if (shown[key] && shown[key].from <= from && shown[key].to >= to) return null;
    const [before, { more }] = [shown[key], listOf(name)];
    shown[key] = { ...fields, from, to };
    listOf(name).more = 0;
    // A read that fails is said, and the days read stay those read before, so the next look at these days reads them.
    return load(name, { quiet: true, failed: (error) => {
      if (before) shown[key] = before;
      else delete shown[key];
      listOf(name).more = more;
      onError(error);
    } });
  }

  /** The records a form's link field can be set to: the first 100, or those whose title has `search`. */
  async function linkChoices(path, field, search = "") {
    if (!api.linkChoices) return [];
    const { items } = await api.linkChoices(slug, { version, screen: screenKey, path, field, search, state: { ...state }, params });
    return items;
  }

  /**
   * A Calendars part's ask of the calendar layer (D-246, `path` the part): what it answers, or null when it was refused,
   * which the frame's snackbar says.
   */
  async function calendars(path, op, input = {}) {
    try {
      return await api.calendars(slug, { screen: screenKey, path, op, input });
    } catch (error) {
      onError(error);
      return null;
    }
  }

  /**
   * An Address books part's ask of the contacts layer (D-249, `path` the part): what it answers, or null when it was
   * refused, which the frame's snackbar says.
   */
  async function addressBooks(path, op, input = {}) {
    try {
      return await api.addressBooks(slug, { screen: screenKey, path, op, input });
    } catch (error) {
      onError(error);
      return null;
    }
  }

  /**
   * A card moved on a board, calendar or timeline (`path`: the part): to a board's choice, or by `to` days. The screen
   * reads its lists again either way, so a refused move goes back where it was; answers whether it moved.
   */
  async function move(path, row, to) {
    busy.value = true;
    try {
      const result = await api.move(slug, { version, screen: screenKey, path, row, to, state: { ...state }, params });
      onEffects(result);
      return true;
    } catch (error) {
      onError(error);
      return false;
    } finally {
      busy.value = false;
      await loadAll({ quiet: true });
    }
  }

  // A button's `go` to another screen, or to this one for another record: the screen it opens reads its own data.
  const leaves = (effects = []) => effects.some((effect) => effect.go && (effect.go.screen !== screenKey
    || Object.entries(effect.go.params || {}).some(([key, value]) => String(params?.[key] ?? "") !== String(value ?? ""))));

  // `typed`: what a quick-add box's Enter adds (D-165), which its steps read as input.value. `saysItself`: the caller
  // shows the steps' notify itself (a row's Undo snackbar says it), so the frame's snackbar doesn't say it too.
  // `refused`: a box that says a refusal under itself (a quick add, a box saving one value) gets its words in place of
  // the frame's snackbar. `rows`: the ids of the rows picked on a list, which its selection's action runs on (D-334).
  async function run(path, { row = null, rows = null, formValues = null, typed = "", saysItself = false, refused = null } = {}) {
    busy.value = true;
    try {
      const picked = rows ? { rows } : {};
      const result = await api.action(slug, { version, screen: screenKey, path, row, ...picked, values: formValues || {}, ...(typed ? { typed } : {}), state: { ...state }, params });
      // A screen being left reads nothing again; one staying reads again quietly, what it shows kept until the new
      // answers arrive, so a button never flashes the screen's parts into skeletons (D-161).
      if (!result.dryRun && !leaves(result.effects)) await loadAll({ quiet: true });
      // A draft's practice copy sends no change notice (D-71): the other screens on the page hear its tables here.
      const practiced = [...new Set((result.practice?.changes || []).map((change) => String(change.table)))];
      if (practiced.length) heardOnThisPage(practiced);
      onEffects(saysItself ? { ...result, effects: (result.effects || []).filter((effect) => !effect?.notify) } : result);
      return result;
    } catch (error) {
      if (refused) refused(errorText(error, "That wasn't saved. Try again."));
      else onError(error);
      return false;
    } finally {
      busy.value = false;
    }
  }

  // A screen value that changed reads again only the queries that read it (D-167, amended): a list after a short pause
  // (typing in a search box), quietly, keeping what it shows until the new answer, so chips and the other lists never
  // flash into skeletons; one record (a dialog's, picked by a tap) at once, loading until it's in, so its dialog never
  // shows the record before. Returns stop(), which the scope it starts in (the app's frame) also calls when it ends.
  const readers = (name) => Object.keys(screen.data || {}).filter((key) => new RegExp(`\\bstate\\.${name}\\b`, "u").test(JSON.stringify(screen.data[key])));

  /**
   * The screen values that narrow query `name` now (a search box's words, a filter's choice): those it reads that are
   * no longer what the screen starts with. An empty list then says nothing matches, and offers `clearFilters`.
   */
  const filtering = (name) => (screen.data?.[name]
    ? Object.entries(screen.state || {}).filter(([key, def]) => !sameState(state[key], startOf(def)) && readers(key).includes(name)).map(([key]) => key)
    : []);
  /** The values narrowing query `name` set back to where the screen starts: the list reads again as they change. */
  function clearFilters(name) {
    for (const key of filtering(name)) state[key] = startOf(screen.state[key]);
  }
  function followState() {
    let timer = null;
    let stopped = false;
    let last = { ...state };
    const waiting = new Set();
    const stop = watch(state, () => {
      const changed = Object.keys(state).filter((name) => state[name] !== last[name]);
      last = { ...state };
      const reading = new Set(changed.flatMap(readers));
      for (const name of reading) {
        if (screen.data[name].record) load(name);
        else waiting.add(name);
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (stopped) return;
        const lists = [...waiting];
        waiting.clear();
        // A new screen value is a new list: it starts again from its first page.
        lists.forEach((name) => {
          listOf(name).more = 0;
          load(name, { quiet: true });
        });
      }, 250);
    }, { deep: true });
    const stopFollowing = () => {
      stopped = true;
      clearTimeout(timer);
      stop();
    };
    // Followed in a scope (the app's frame), it stops when the scope ends: leaving the app reads nothing more.
    if (getCurrentScope()) onScopeDispose(stopFollowing);
    return stopFollowing;
  }

  // A member on the live app adds files and pictures to records (D-130); a visitor doesn't, nor a draft's practice data.
  // A member sees a record's pictures; a visitor can't open the home's files.
  const attachesFiles = !visitor && version !== "draft";
  const showsPictures = !visitor;
  // Files and pictures chosen in a create form go onto the record once its button made it (D-140): a member's through
  // the Data routes, a visitor's through the public app's, which takes them only for the record their submission made.
  const filesOnNew = attachesFiles || Boolean(api.attachNew);
  const attachNew = (made, field, file, onProgress, signal = null) =>
    (api.attachNew ? api.attachNew(slug, { field, file, onProgress, signal }) : appsApi.attachFile(made.table, made.id, field, file, onProgress, signal));
  // Cards move where the screen's routes can move them, never in a view (it only shows).
  const moves = Boolean(api.move) && !readOnly;
  return {
    slug, state, data, grandTotals, attention, refusals, loading, busy, dialogs, dialogRows, openDialog, forms, tables, people, screen, screenKey, screens, tableNamed, queryTable, referenced, evaluate,
    rowScope, load, loadAll, reloadChanged, run, move, moves, linkChoices, calendars, addressBooks, lists, browse, showMore, showDays, followState, stop, signal: reading.signal, version,
    filtering, clearFilters,
    attachesFiles, filesOnNew, attachNew, showsPictures
  };
}
