import { ME, VISITOR, celSchema, formulaChecker, isFixedFormula, isFormula } from "./formulas.js";
import { calculatedFormulas, calculatedFrom, isCalculated, storedFieldIds } from "./calculated.js";
import { DATA_REFERENCE, closest, fieldsIn, formFieldKey, isObject, toIds } from "./definitions.js";
import { callProblem, checkNamedFormulas, filterCallProblem, functionsForCheck, knownCalls } from "./namedFormulas.js";
import { checkVisitorAccess } from "./visitorAccess.js";
import { LINES_TABLES, checkLines, expandLines } from "./lines.js";
import { LIBRARY_PARTS, LOOK_PARTS, PIECE_ORIGINS, checkLookPart, expandApp, pieceAt, pieceNamed, piecedScreen, refuseOverlappingScreens } from "./library.js";
import { checkOnSubmit } from "./onSubmit.js";
import { APP_ICON_NAMES, ICON_REFUSAL } from "./appIcons.js";
import { checkComputer } from "./computerCheck.js";
import { checkBrief } from "./botBrief.js";
import { checkAppTests } from "./appTests.js";
import { BOARD_CATALOG, BOARD_READ_ONLY, ROW_FORMULAS, boardRow, checkBoard, isBoard } from "./boards.js";
import { calculatedOrder, compileWhere, idsOnlyMatched } from "./where.js";
import { everyProblem } from "./rhythm.js";
import { CHIP_TONES, SHOWN_RECORDS, checkEmpty, checkFab, checkFormFieldWords, checkInput, checkRowPart, checkScriptRowSteps, checkSwipe, fromScript } from "./listParts.js";
import { MOST_CHOICES, checkButtonWalls, knownChipCount, tooManyChips } from "./choices.js";
import { STATE_TYPES, multipleSelectBinds, splitMultiple } from "./screenState.js";
import { PANE_CATALOG, SETTINGS_SCREEN, checkMaterialParts, checkNavigationShape, checkOnePurpose, checkOwnTable, checkScreenPlaces, emptyNeeded } from "./screenShape.js";

export { withCopies } from "./viewCopies.js";

// The save check (D-35): an app is saved only when every part, setting, table, field, screen and
// formula is known and well typed, and every list filter can become SQL. Errors name the exact
// place, so the Builder can fix them. The definition here uses names, as the Builder writes it.
const CATALOG = {
  row: ["content"],
  grid: ["columns", "content"],
  text: ["value", "size", "icon"], // a section title's icon, on a small tonal tile (D-177, amended)
  chip: ["value", "tone"],
  spacer: [],
  button: ["label", "icon", "emphasis", "disabled", "do", "confirm"],
  // A quick-add box (D-165): `onEnter` adds what was typed; `suggest` offers a list's titles; `hint` and `suffix` (D-170).
  input: ["bind", "label", "icon", "inputType", "onEnter", "suggest", "hint", "suffix"],
  // `groupBy` heads the rows by a formula of the row; `swipe` is a row's left swipe (and its button), with Undo (D-165).
  table: ["rows", "columns", "onRowClick", "rowActions", "search", "groupBy", "swipe", "empty"],
  // Material 3's list, filter chips and FAB (D-167, listParts.js): an item's tap opens it; its checkbox and its trailing
  // button or menu run their own steps; chips pick several things; a FAB is the screen's one main action.
  list: ["rows", "title", "supporting", "overline", "leading", "colour", "life", "trailing", "onOpen", "groupBy", "swipe", "empty"],
  // `menu`, a records piece's filter's (library.js): past MOST_CHOICES rows the platform draws them as a select so named.
  chips: ["rows", "label", "selected", "do", "menu"],
  // A select (D-283, choices.js): one line opening a menu of its rows, what's picked kept in a text screen value, several
  // in a list one with `multiple`; for choosing among more than chips hold.
  select: ["rows", "label", "bind", "option", "value", "multiple"],
  fab: ["label", "icon", "do"],
  field: ["label", "value", "icon", "hideEmpty"],
  form: ["record", "table", "fields", "buttons", "onSubmit"],
  totals: ["label", "rows"],
  chart: ["label", "kind", "rows", "measure"],
  progress: ["value", "max", "label"], // a progress bar (D-143): `value` out of `max`, 100 unless it says
  tabs: ["tabs"],
  dialog: ["key", "title", "content"],
  view: ["view", "copy", "screen", "params"],
  // The home's Google and Outlook calendars, picked and linked (D-246, layerParts.js): ready-made, its `title` its own.
  calendars: ["title"],
  // The home's Google and Outlook address books, picked and read into its contacts (D-249, layerParts.js), alike.
  address_books: ["title"],
  // Line items (lines.js): the shown record's child records, added, edited and removed in place.
  lines: ["record", "table", "link", "columns", "fields", "label", "add", "preset"],
  ...LIBRARY_PARTS, // records as cards, tiles or a feed; a record's head, focal value and notices (library.js)
  // Boards, calendars and timelines (boards.js); a screen's supporting pane and its bar actions (D-170, screenShape.js).
  ...BOARD_CATALOG,
  ...PANE_CATALOG
};
// What a view (D-55) and an app's copy of one may hold: parts that only show things.
const READ_ONLY = {
  ...Object.fromEntries(["row", "grid", "text", "chip", "spacer", "field", "totals", "chart", "progress", "tabs"].map((type) => [type, CATALOG[type]])),
  input: ["bind", "label", "icon", "inputType"],
  table: ["rows", "columns", "groupBy", "empty"],
  list: ["rows", "title", "supporting", "overline", "colour", "life", "groupBy", "empty"],
  ...Object.fromEntries(Object.entries(LIBRARY_PARTS).map(([type, keys]) => [type, keys.filter((key) => key !== "onOpen")])),
  ...BOARD_READ_ONLY
};
// The layers' ready-made parts (D-246, D-249), by the names people know them by.
const LAYER_PARTS = Object.freeze({ calendars: "Calendars", address_books: "Address books" });
const READ_ONLY_QUERY = new Set(["record", "from", "id", "where", "sort", "limit", "groupBy", "by", "sum", "avg", "grandTotal", "every"]);
// The periods a date field's totals can be grouped by (D-140), in the home's time zone.
const GROUP_PERIODS = ["day", "week", "month", "year"];
const VIEW_SETTINGS = new Set(["params", "state", "data", "content", "style"]);
const STEPS = ["go", "create", "update", "markObsolete", "notify", "celebrate", "openDialog", "closeDialog", "askBot", "runScript", "set", "if"];
// The icons a screen's parts may show (D-307): the platform's own part icons first, then every app icon, so a
// screen can show a bin, a plate or anything an app's tile can wear.
export const PART_ICONS = Object.freeze(["search", "edit", "back", "save", "add", "open", "check", "close", "person", "mail", "phone", "calendar", "week", "chart", "star", "cart", "box", "shop", "tag", "kitchen", "hourglass", "done", "unlock", "lock", "money", "clock", "place", "notes", "document", "picture", "alert", "idea"]);
export const ICONS = Object.freeze([...new Set([...PART_ICONS, ...APP_ICON_NAMES])]);
const CHOICES = {
  size: ["headline", "title", "body"],
  tone: CHIP_TONES,
  emphasis: ["primary", "subtle"],
  icon: ICONS,
  inputType: ["text", "number"],
  kind: ["bar", "line", "pie"],
  measure: ["count", "total"]
};
const BOOLEAN_SETTINGS = new Set(["showIf", "disabled", "required"]);
// The name of a list in a script's answer that a query picks (`{ of, pick }`).
const PICKED_LIST = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/u;
const KEY = /^[a-z][a-z0-9_-]{0,63}$/u;
const LIMITS = { screens: 40, nodes: 400, depth: 12, queries: 12, views: 6, rows: 100 };

/**
 * `bots`, when given, are the names of the home's bots, for hand-off steps. `scripts`, when given,
 * are the app's scripts ([{ key, kind, params }]): buttons and queries must name one of the right
 * kind, and formulas may call its functions. `views`, when given, are the home's views
 * ([{ key, params }]), for view parts. `readOnly` holds every screen to the parts of a view. `parents: false` asks no
 * screen below the top level for its parent (NO_PARENT), for a save that changes no screen's place on an app saved
 * before it had to name one (D-211): a view's copy taking its newer version, the Builder keeping a test.
 */
export const checkApp = (definition, tables, options = {}) => checkAppWithIds(definition, tables, options).errors;

/**
 * checkApp's problems, and the definition with its names as ids (toIds), which the check works out to find unknown
 * names and a save stores: once for both (`ids` is null for a definition with no screens).
 */
export function checkAppWithIds(definition, tables, options = {}) {
  const { bots = null, scripts = null, views = null, readOnly = false, before = undefined, parents = true } = options;
  const errors = [];
  const report = (path, message) => errors.push({ path, message });
  const pieceNames = []; // the parts records pieces stand for, reported at the piece under its names (library.js)
  const live = tables.filter((table) => !table.obsolete);
  const tableNamed = (name) => live.find((table) => table.key === name);

  if (!definition || typeof definition !== "object" || Array.isArray(definition)) {
    return { errors: [{ path: "", message: "An app must be an object with screens." }], ids: null };
  }
  const screens = definition.screens;
  if (!screens || typeof screens !== "object" || !Object.keys(screens).length) {
    return { errors: [{ path: "screens", message: "An app needs at least one screen." }], ids: null };
  }
  const screenKeys = Object.keys(screens);
  if (screenKeys.length > LIMITS.screens) report("screens", `At most ${LIMITS.screens} screens.`);
  for (const key of screenKeys) if (!KEY.test(key)) report(`screens.${key}`, "Screen names use a–z, 0–9, _ and -, starting with a letter.");
  if (!screens[definition.home]) report("home", `"${definition.home ?? ""}" must name one of the screens: ${screenKeys.join(", ")}.`);
  if (screens[definition.home]?.copiedFrom) report("home", "a copy of a view can't be the app's first screen.");
  // The platform's Settings page has the address /apps/<app>/settings (D-168): no screen of the app's own takes it.
  if (Object.hasOwn(screens, "settings")) report("screens.settings", SETTINGS_SCREEN);
  // The navigation's size, labels and style (D-168, D-173), and each item's screen, icon and Settings flag.
  checkNavigationShape(definition, { report, screens, icons: ICONS });

  // Unknown tables and fields, with suggestions. Formulas at these paths aren't type-checked again.
  const { definition: ids, errors: nameErrors } = toIds(definition, tables);
  const reported = new Set();
  for (const error of nameErrors) {
    if (reported.has(`${error.path}|${error.message}`)) continue;
    reported.add(`${error.path}|${error.message}`);
    report(error.path, error.message);
  }
  const named = new Set(nameErrors.map((error) => error.path));

  // Public screens: `public.home` is where visitors start, and it must be a public screen.
  const publicScreens = screenKeys.filter((key) => screens[key]?.public === true);
  if (definition.public !== undefined || publicScreens.length) {
    if (!publicScreens.length) {
      report("public", 'no screen is public; mark one with "public": true.');
    } else if (!publicScreens.includes(definition.public?.home)) {
      report("public.home", `must name a public screen: ${publicScreens.join(", ")}.`);
    }
    checkPublicRules(definition, { tables, tableNamed, report });
  }

  // The app's own files for its programs on its bot's computer (D-146), never on a public app.
  const isPublic = definition.public !== undefined || publicScreens.length > 0;
  if (definition.computer !== undefined) checkComputer(definition.computer, { report, isPublic });
  // What the app's bot is told for it and offers on each screen (D-147): plain words, kept short.
  checkBrief(definition, { report });
  // The app's own tests (D-175): their shape, their limits, and the screens and buttons they name.
  const runningApp = expandApp(definition, live); // its records pieces as their parts, worked out once for both checks
  checkAppTests(runningApp, { report });

  // The app's named formulas (D-78), callable like its script functions from every formula below.
  checkNamedFormulas(definition, { scripts, report });
  const functions = functionsForCheck(definition.formulas, scripts);
  const known = knownCalls(definition.formulas, scripts);
  for (const [screenKey, screen] of Object.entries(screens)) {
    if (!isObject(screen)) {
      report(`screens.${screenKey}`, 'is a screen: an object with its parts, such as { "content": [ … ] }.');
      continue;
    }
    // A screen is checked as it runs, its records pieces (library.js) and line items (lines.js) as the parts they stand for.
    const pieced = piecedScreen(`screens.${screenKey}`, screen, { screens, tableNamed, report, named, tables: live, before: before === undefined ? undefined : before?.screens?.[screenKey] ?? null });
    const running = checkLines(`screens.${screenKey}`, pieced, { tableNamed, report }) ? expandLines(pieced) : pieced;
    checkScreen(`screens.${screenKey}`, running, { screens, tableNamed, report, named, bots, scripts, views, readOnly, functions, known, pieceNames });
    if (screen?.public === true) checkPublicScreen(`screens.${screenKey}`, running, { screens, report, tableNamed, rules: definition.public });
    if (isObject(running)) [checkOnePurpose, ...(running.copiedFrom ? [] : [checkMaterialParts])].forEach((check) => check(`screens.${screenKey}`, running, { report }));
  }
  // Titles, parents and the back arrow the platform gives every screen below the top level (D-167).
  const placeOf = (node, path) => PIECE_ORIGINS.get(node)?.path ?? path; // a part a records piece made: the piece's
  checkScreenPlaces(runningApp, { report, icons: ICONS, readOnly, parents, placeOf });
  if (before !== undefined) refuseOverlappingScreens(definition, before, report); // the Builder's main screens (D-177)
  return { errors: errors.map((error) => ({ ...error, path: pieceNamed(error.path, pieceNames) })), ids };
}

// How visitors of an app that asks them to sign in may do it (owner, 2026-10-29); "code" by default.
const SIGN_IN_METHODS = ["code", "link", "google", "microsoft", "github"];
// Visitors (D-35, owner 2026-10-29): how they sign in, and what each table lets them reach (visitor
// access, D-66: shared/visitorAccess.js).
function checkPublicRules(definition, { tables, tableNamed, report }) {
  const rules = definition.public || {};
  if (rules.signIn !== undefined && !["none", "required"].includes(rules.signIn)) report("public.signIn", "must be none or required.");
  if (rules.signInWith !== undefined) {
    if (
      !Array.isArray(rules.signInWith) ||
      !rules.signInWith.length ||
      !rules.signInWith.every((method) => SIGN_IN_METHODS.includes(method))
    ) {
      report("public.signInWith", `lists one or more of: ${SIGN_IN_METHODS.join(", ")}.`);
    }
    if (rules.signIn !== "required") report("public.signInWith", "only applies when signIn is required.");
  }
  if (rules.tables !== undefined && !(rules.tables && typeof rules.tables === "object" && !Array.isArray(rules.tables))) {
    return report("public.tables", 'lists what visitors may reach, table by table, e.g. { "leads": { "can": ["create"], "write": ["name", "email"] } }.');
  }
  checkVisitorAccess(definition, tables, { tableNamed, report });
}

/**
 * A preset that is exactly one of the screen's own params ("=params.event"), the record a public page is about: its
 * name, or null. The gate still holds the value to what visitors may reach (a link only to a row they can read).
 */
export function pageParamOf(value, screen) {
  const name = /^=params\.([A-Za-z_][A-Za-z0-9_]*)$/u.exec(String(value))?.[1];
  return name && Object.hasOwn(screen?.params || {}, name) ? name : null;
}

/**
 * A public screen never wakes a bot and never marks records obsolete; it can only go to other
 * public screens. A visitor adds through a create form and edits through an edit form, exactly the
 * fields shown. What it reaches is checked against visitor access above.
 */
function checkPublicScreen(base, screen, { screens, report, tableNamed, rules }) {
  // The owner of a visitor's own rows, which the server sets from their sign-in (visitorAccess.js): never theirs to fill.
  const ownerOf = (table) => (rules?.signIn === "required" ? rules.tables?.[table]?.owner ?? null : null);
  const steps = (path, list, form) => (list || []).forEach((step, index) => {
    const [kind] = Object.keys(step || {});
    const at = `${path}[${index}]`;
    if (kind === "go") {
      if (screens[step.go?.screen] && screens[step.go.screen].public !== true) {
        report(`${at}.go.screen`, "a public screen can only go to another public screen.");
      }
    } else if (kind === "create") {
      if (!form?.table) {
        report(at, "on a public screen, only a create form's button can add a record.");
      } else if (step.create?.table !== form.table) {
        report(`${at}.create.table`, `must be the form's table, ${form.table}.`);
      }
      if (step.create?.values !== "=form.values") {
        report(`${at}.create.values`, 'on a public screen, a form adds exactly what it shows: "=form.values".');
      }
      // Fixed values the app sets (never the visitor), and every required field must be covered.
      const preset = step.create?.preset || {};
      for (const [name, value] of Object.entries(preset)) {
        if ((isFormula(value) && !isFixedFormula(value) && !pageParamOf(value, screen)) || (value !== null && typeof value === "object")) {
          report(
            `${at}.create.preset.${name}`,
            'a preset is a fixed value, "=today()" / "=now()", or one of the screen\'s params ("=params.event"); it can\'t read the form or the visitor.'
          );
        }
      }
      const shown = new Set((form?.fields || []).map(formFieldKey));
      for (const field of (tableNamed(form?.table)?.fields || []).filter((entry) => !entry.obsolete && entry.options?.required)) {
        if (!shown.has(field.key) && !(field.key in preset) && field.key !== ownerOf(form?.table)) {
          report(
            `${at}.create`,
            `${field.key} is required: show it in the form, or give it a fixed value in preset, e.g. "preset": { "${field.key}": ` +
              `${field.type === "choice" ? JSON.stringify(field.options?.choices?.[0] ?? "") : '"…"'} }.`
          );
        }
      }
    } else if (kind === "update") {
      if (!form?.record || step.update?.record !== form.record) {
        report(at, "on a public screen, only an edit form's button can change its record.");
      }
      if (step.update?.set !== "=form.values") {
        report(`${at}.update.set`, 'on a public screen, a form saves exactly what it shows: "=form.values".');
      }
    } else if (kind === "if") {
      steps(`${at}.if.then`, step.if?.then, form);
      steps(`${at}.if.else`, step.if?.else, form);
    } else if (!["notify", "celebrate", "openDialog", "closeDialog", "set"].includes(kind)) {
      report(
        at,
        "on a public screen, steps can go, notify, open or close a dialog, set a screen value, or save a form; never ask a bot or mark records obsolete."
      );
    }
  });
  const nodes = (path, list, form = null) => (list || []).forEach((node, index) => {
    const at = `${path}[${index}]`;
    if (node?.type === "input") return steps(`${at}.onEnter`, node.onEnter, form);
    if (node?.type === "view") report(at, "a public screen can't show a view yet.");
    if (node?.type === "list" || node?.type === "chips") return report(at, `a ${node.type === "list" ? "list" : "chips"} part is for the home's people: a public screen can't have one yet; use a table.`);
    // The layers' parts link the home's own calendars and books, as a member (D-246, D-249): a visitor can't use them.
    if (LAYER_PARTS[node?.type]) return report(at, `a ${LAYER_PARTS[node.type]} part is for the home's people: a public screen can't have one.`);
    steps(`${at}.do`, node?.do, form);
    steps(`${at}.onRowClick`, node?.onRowClick, form);
    steps(`${at}.swipe.do`, node?.swipe?.do, form);
    steps(`${at}.swipe.undo`, node?.swipe?.undo, form);
    steps(`${at}.onClick`, node?.onClick, form);
    steps(`${at}.onOpen`, node?.onOpen, form); // cards, a gallery or a feed opening a record (D-177)
    nodes(`${at}.rowActions`, node?.rowActions, form);
    nodes(`${at}.content`, node?.content, form);
    (node?.tabs || []).forEach((tab, tabIndex) => nodes(`${at}.tabs[${tabIndex}].content`, tab?.content, form));
    if (node?.type === "form") nodes(`${at}.buttons`, node.buttons, node);
  });
  nodes(`${base}.content`, screen.content);
}

/**
 * Why a query setting can't name a calculated field (D-78): filters, sorting and grouping run in the
 * database, where it isn't stored.
 */
function calculatedRefusal(table, name, doing) {
  const field = table.fields.find((entry) => !entry.obsolete && entry.key === name);
  if (!isCalculated(field)) return null;
  const from = calculatedFrom(table, field);
  return `"${name}" is a calculated field, and ${doing} runs in the database, where it isn't stored, so it can't use it yet.` +
    `${from.length ? ` Use the fields it's worked out from (${from.join(", ")}), or show it in a column.` : ""}`;
}

function checkScreen(base, screen, { screens, tableNamed, report, named, bots, scripts, views, readOnly, functions, known, pieceNames }) {
  // The screen's variables objects are made for the walk and never changed after: each is written out once (formulaChecker).
  const formulas = formulaChecker();
  const checkFormula = formulas.check;
  const onlyShows = readOnly || Boolean(screen.copiedFrom);
  const catalog = onlyShows ? READ_ONLY : CATALOG;
  const script = (path, key, kind) => {
    if (typeof key !== "string" || !key) return report(path, `must name a ${kind} script of this app.`);
    if (scripts && !scripts.some((entry) => entry.key === key && entry.kind === kind)) {
      report(
        path,
        `this app has no ${kind} script "${key}". ${kind === "source" ? "Data" : "Button"} scripts: ${
          scripts
            .filter((entry) => entry.kind === kind)
            .map((entry) => entry.key)
            .join(", ") || "none"
        }.`
      );
    }
  };
  // Definitions come from a model: a wrong shape is reported here, and treated as absent below.
  for (const name of ["state", "params", "data"]) {
    if (screen[name] !== undefined && !isObject(screen[name])) report(`${base}.${name}`, `must be an object of named ${name === "data" ? "queries" : "values"}.`);
  }
  const screenState = isObject(screen.state) ? screen.state : {};
  const screenParams = isObject(screen.params) ? screen.params : {};
  const screenData = isObject(screen.data) ? screen.data : {};
  const state = Object.fromEntries(Object.entries(screenState).map(([name, def]) => {
    const texts = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
    if (!STATE_TYPES[def?.type]) {
      report(`${base}.state.${name}`, "type must be string, double, bool or list.");
    } else if (def.type === "list" && def.default !== undefined && !texts(def.default)) {
      report(`${base}.state.${name}.default`, "is a list of texts, such as [] for nothing ticked.");
    }
    return [name, STATE_TYPES[def?.type] || "string"];
  }));
  // A multiple select's value is a list (D-283, amended 2026-12-16): split at commas, a choice with a comma in it broke.
  const ticked = multipleSelectBinds(screen);
  const params = Object.fromEntries(Object.keys(screenParams).map((name) => [name, "string"]));
  const queries = Object.entries(screenData).filter(([name, query]) => {
    if (!isObject(query)) report(`${base}.data.${name}`, 'must be a query, such as { "from": "<table>" }.');
    return isObject(query);
  });
  if (queries.length > LIMITS.queries) report(`${base}.data`, `At most ${LIMITS.queries} queries per screen.`);
  const data = {};
  for (const [name, query] of queries) {
    const table = tableNamed(query.record || query.from);
    data[name] = fromScript(query) ? "dyn" : query.record && table ? celSchema(table) : "list";
  }
  // Public screens can also read who the visitor is; a member's screens, who the member is (`me`).
  const who = screen.public === true ? { visitor: VISITOR } : { me: ME };
  const pageVariables = { state, params, data, ...who };

  const formula = (path, value, variables, expected, { noFunctions = false } = {}) => {
    if (!isFormula(value) || named.has(path)) return;
    const split = splitMultiple(value, ticked);
    if (split) {
      report(
        path,
        `state.${split.name} is the list its multiple select keeps, so a choice with a comma in it stays one choice: write "${split.field} in state.${split.name}" ` +
          `(with "size(state.${split.name}) == 0 ||" before it, for all while nothing is ticked), never state.${split.name}.split(",").`
      );
      return;
    }
    const result = checkFormula(variables, value, noFunctions ? null : functions);
    if (result.error) {
      // An unknown name or the wrong number of values, said plainly (CEL says "no matching overload").
      report(path, (noFunctions ? filterCallProblem(value, known) : callProblem(value, known)) || result.error);
    } else if (expected && result.type !== expected && result.type !== "dyn" && !(expected === "a number" && ["int", "double"].includes(result.type))) {
      report(path, `must be ${expected}, but this formula gives ${result.type}.`);
    }
  };

  for (const [name, query] of queries) {
    const path = PIECE_ORIGINS.get(query)?.path ?? `${base}.data.${name}`; // a records piece's query is the piece's (library.js)
    if (onlyShows) {
      if (fromScript(query)) {
        report(`${path}.${query.script !== undefined ? "script" : "of"}`, "a view can't run scripts; it reads the home's tables.");
        continue;
      }
      for (const key of Object.keys(query)) if (!READ_ONLY_QUERY.has(key)) report(`${path}.${key}`, `"${key}" isn't a setting of a query.`);
    }
    // A list picked from another query's script (`of`): that query runs it once, for every list picked from its answer.
    if (query.of !== undefined && query.script === undefined) {
      const source = screenData[query.of];
      if (typeof query.of !== "string" || !isObject(source) || source.script === undefined) {
        const runs = Object.entries(screenData).filter(([, entry]) => isObject(entry) && entry.script !== undefined).map(([key]) => key);
        report(`${path}.of`, `names another query of this screen that runs a script, whose answer holds the list to pick. Queries that run one: ${runs.join(", ") || "none"}.`);
      }
      if (typeof query.pick !== "string" || !PICKED_LIST.test(query.pick)) {
        report(`${path}.pick`, 'names the list to take from that script\'s answer, e.g. "first" for { "first": [...] }.');
      }
      for (const key of Object.keys(query)) {
        if (!["of", "pick"].includes(key)) report(`${path}.${key}`, "a query that picks from another's script has only of and pick.");
      }
      continue;
    }
    // A script's data: its input formulas see the page (state, params, visitor), never records.
    if (query.script !== undefined) {
      if (query.record || query.from) report(path, "a query has one of record, from or script.");
      script(`${path}.script`, query.script, "source");
      for (const key of Object.keys(query)) {
        if (!["script", "input"].includes(key)) report(`${path}.${key}`, "a script query has only script and input.");
      }
      if (query.input !== undefined && (typeof query.input !== "object" || Array.isArray(query.input) || query.input === null)) {
        report(`${path}.input`, 'is an object of values or formulas, e.g. { "search": "=state.search" }.');
      }
      for (const [key, value] of Object.entries(query.input || {})) {
        formula(`${path}.input.${key}`, value, { state, params, ...who });
      }
      continue;
    }
    if (Boolean(query.record) === Boolean(query.from)) report(path, "needs exactly one of record or from.");
    const table = tableNamed(query.record || query.from);
    if (!table) continue;
    if (query.record) {
      if (!isFormula(query.id)) report(`${path}.id`, "a single-record query needs an id formula, e.g. \"=params.id\".");
      formula(`${path}.id`, query.id, { state, params }, "string");
    }
    if (query.where && !named.has(`${path}.where`)) {
      const variables = { ...celSchema(table), state, params, ...who };
      formula(`${path}.where`, query.where, variables, "bool", { noFunctions: true });
      // A calculated number or money field is worked out in the database (arithmetic over number fields, D-140); the
      // compile below refuses one that isn't. Any other calculated field can't be filtered on, which says why, alone.
      const refusals = [...new Set(fieldsIn(query.where, { bareTable: table.key }).map(([, used]) => used))].map((name) => {
        const field = table.fields.find((entry) => !entry.obsolete && entry.key === name);
        return ["number", "money"].includes(field?.type) ? null : calculatedRefusal(table, name, "a filter");
      }).filter(Boolean);
      try {
        // A record's own id is matched as ids are (D-166): with ==, != or in, such as the shops picked in a screen value.
        const environment = formulas.environment(variables);
        const compiled = compileWhere(variables, query.where, { calculated: calculatedFormulas(table), environment });
        if (!idsOnlyMatched(compiled)) {
          report(`${path}.where`, 'a record\'s id is matched with ==, != or in, like "=id == params.id" or "=id in state.picked.split(\\",\\")".');
        }
      } catch (error) {
        if (!refusals.length) report(`${path}.where`, error.message);
      }
      for (const refusal of refusals) report(`${path}.where`, refusal);
    }
    if (typeof query.sort === "string") {
      // A calculated number or money field sorts when it's arithmetic over number fields (D-140).
      const key = query.sort.replace(/^-/u, "");
      const field = table.fields.find((entry) => !entry.obsolete && entry.key === key);
      const sortable = isCalculated(field) && ["number", "money"].includes(field.type) &&
        calculatedOrder(field, celSchema(table), calculatedFormulas(table), storedFieldIds(table));
      const refusal = sortable ? null : calculatedRefusal(table, key, "sorting");
      if (refusal) report(`${path}.sort`, refusal);
    }
    if (typeof query.groupBy === "string") {
      const refusal = calculatedRefusal(table, query.groupBy, "grouping");
      if (refusal) report(`${path}.groupBy`, refusal);
    }
    if (query.by !== undefined) {
      const grouped = table.fields.find((entry) => !entry.obsolete && entry.key === query.groupBy);
      if (!GROUP_PERIODS.includes(query.by)) report(`${path}.by`, `groups a date by ${GROUP_PERIODS.join(", ")}.`);
      else if (!grouped || grouped.type !== "date") report(`${path}.by`, "needs groupBy to be a date field.");
    }
    if (query.limit !== undefined) {
      if (!query.from || query.groupBy) report(`${path}.limit`, "only a list has a limit.");
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > LIMITS.rows) {
        report(`${path}.limit`, `must be a whole number from 1 to ${LIMITS.rows}.`);
      }
    }
    if (query.grandTotal !== undefined) {
      if (typeof query.grandTotal !== "boolean") report(`${path}.grandTotal`, "must be true or false.");
      if (!query.groupBy) report(`${path}.grandTotal`, "needs groupBy.");
    }
    // How often something runs out, per group (D-164).
    const everyWrong = query.every === undefined ? null : everyProblem(table, query);
    if (everyWrong) report(`${path}.${everyWrong[0]}`, everyWrong[1]);
    if (query.sum && query.avg) report(path, "use sum or avg, not both.");
    for (const key of ["sum", "avg"]) {
      const field = table.fields.find((entry) => entry.key === query[key]);
      if (query[key] && field && !["number", "money"].includes(field.type)) {
        report(`${path}.${key}`, `"${query[key]}" must be a number or money field.`);
      }
      if (query[key] && !query.groupBy) report(`${path}.${key}`, "needs groupBy.");
    }
  }

  const records = (reference, kind, path, variables = null) => {
    // A row of a table, in its row actions and row click: that row's own record.
    if (reference === "=row" && kind === "record" && variables?.row) return rowTables.get(variables.row) ?? null;
    const name = DATA_REFERENCE.exec(String(reference || ""))?.[1];
    const query = name && screenData[name];
    if (!isObject(query)) {
      report(path, "must be \"=data.<query>\" naming a query of this screen.");
      return null;
    }
    if (kind === "list" && fromScript(query)) return null; // a script's rows: fields as the script names them
    if (kind === "record" ? !query.record : !query.from) report(path, `must name a ${kind === "record" ? "single-record" : "list"} query.`);
    return tableNamed(query.record || query.from) || null;
  };

  // Each table part's row schema and its table, for a step whose record is "=row".
  const rowTables = new Map();
  const dialogs = new Set();
  const collectDialogs = (nodes) => (Array.isArray(nodes) ? nodes : []).forEach((node) => {
    if (node?.type === "dialog" && node.key) dialogs.add(node.key);
    collectDialogs(node?.content);
    (Array.isArray(node?.tabs) ? node.tabs : []).forEach((tab) => collectDialogs(tab?.content));
  });
  collectDialogs(screen.content);

  // A calculated field (D-78) is worked out from the record's other fields; a step never sets one.
  const notSettable = (table, values, path) => {
    if (!table || !values || typeof values !== "object") return;
    for (const name of Object.keys(values)) {
      if (isCalculated(table.fields.find((field) => !field.obsolete && field.key === name))) {
        report(`${path}.${name}`, `"${name}" is a calculated field, worked out from the record's other fields, so a step can't set it.`);
      }
    }
  };

  const checkSteps = (path, steps, variables) => {
    if (steps === undefined) return;
    if (!Array.isArray(steps)) return report(path, "must be a list of steps.");
    steps.forEach((step, index) => {
      const at = `${path}[${index}]`;
      const kinds = Object.keys(step || {});
      if (kinds.length !== 1 || !STEPS.includes(kinds[0])) return report(at, `must be one of: ${STEPS.join(", ")}.`);
      const [kind] = kinds;
      const value = step[kind];
      if (kind === "go") {
        // Not { screen }: what it takes, with the screens it may name, never a screen called "undefined".
        if (!value || typeof value !== "object" || typeof value.screen !== "string") {
          return report(`${at}.go`, `is { "screen": "<key>" }, the screen it opens by its key (this app's: ${Object.keys(screens).join(", ")}), with params when that screen needs them.`);
        }
        const target = Object.hasOwn(screens, value.screen) ? screens[value.screen] : null;
        if (!target) return report(`${at}.go.screen`, `screen "${value.screen}" doesn't exist.`);
        if (target.copiedFrom) return report(`${at}.go.screen`, "a copy of a view shows inside a screen, not on its own.");
        for (const [name, setting] of Object.entries(value.params || {})) {
          if (!target.params?.[name]) report(`${at}.go.params.${name}`, `screen "${value.screen}" has no parameter "${name}".`);
          formula(`${at}.go.params.${name}`, setting, variables, "string");
        }
        for (const name of Object.keys(target.params || {})) {
          if (!(name in (value.params || {}))) report(`${at}.go.params`, `screen "${value.screen}" needs "${name}".`);
        }
      }
      if (kind === "update") {
        const target = records(value?.record, "record", `${at}.update.record`, variables);
        if (typeof value?.set === "string") {
          formula(`${at}.update.set`, value.set, variables, "map");
        } else {
          for (const [name, setting] of Object.entries(value?.set || {})) formula(`${at}.update.set.${name}`, setting, variables);
          notSettable(target, value?.set, `${at}.update.set`);
        }
      }
      if (kind === "create") {
        if (!tableNamed(value?.table) && !named.has(`${at}.create.table`)) report(`${at}.create.table`, "needs an existing table.");
        if (typeof value?.values === "string") {
          formula(`${at}.create.values`, value.values, variables, "map");
        } else {
          for (const [name, setting] of Object.entries(value?.values || {})) formula(`${at}.create.values.${name}`, setting, variables);
          notSettable(tableNamed(value?.table), value?.values, `${at}.create.values`);
        }
        notSettable(tableNamed(value?.table), value?.preset, `${at}.create.preset`);
      }
      if (kind === "markObsolete") records(value?.record, "record", `${at}.markObsolete.record`, variables);
      if (kind === "notify" || kind === "celebrate") formula(`${at}.${kind}`, value, variables, "string"); // celebrate: confetti and words (D-143)
      if (kind === "celebrate" && (typeof value !== "string" || !value.trim())) report(`${at}.celebrate`, "is the words to celebrate with, or a formula giving them.");
      if (kind === "askBot") {
        if (typeof value?.bot !== "string" || !value.bot.trim()) {
          report(`${at}.askBot.bot`, "must name a bot of this home.");
        } else if (bots && !bots.includes(value.bot)) {
          report(`${at}.askBot.bot`, `there's no bot called "${value.bot}" in this home. Bots: ${bots.join(", ") || "none"}.`);
        }
        if (!isFormula(value?.task)) {
          report(`${at}.askBot.task`, 'must be a formula giving the task in words, like ="Look up " + row.name.');
        } else {
          formula(`${at}.askBot.task`, value.task, variables, "string");
        }
      }
      if (kind === "openDialog" && !dialogs.has(value)) report(`${at}.openDialog`, `there is no dialog "${value}" on this screen.`);
      // A screen value set from a formula (a row's id, a text), as an input would set it.
      if (kind === "set") {
        const declared = screen.state?.[value?.state];
        if (!declared) report(`${at}.set.state`, `must name one of this screen's state values: ${Object.keys(screen.state || {}).join(", ") || "none"}.`);
        else formula(`${at}.set.value`, value?.value, variables, declared.type === "double" ? "double" : declared.type === "bool" ? "bool" : "string");
      }
      // A branch (D-140): `then` steps when `when` holds as the button is pressed, else the `else` steps.
      if (kind === "if") {
        formula(`${at}.if.when`, value?.when, variables, "bool");
        checkSteps(`${at}.if.then`, value?.then ?? [], variables);
        checkSteps(`${at}.if.else`, value?.else, variables);
        for (const key of Object.keys(value || {})) if (!["when", "then", "else"].includes(key)) report(`${at}.if.${key}`, "if has only when, then and else.");
      }
      if (kind === "runScript") {
        script(`${at}.runScript.script`, value?.script, "action");
        if (value?.input !== undefined && (typeof value.input !== "object" || Array.isArray(value.input) || value.input === null)) {
          report(`${at}.runScript.input`, 'is an object of values or formulas, e.g. { "id": "=row.id" }.');
        }
        for (const [key, setting] of Object.entries(value?.input || {})) formula(`${at}.runScript.input.${key}`, setting, variables);
        for (const key of Object.keys(value || {})) {
          if (!["script", "input"].includes(key)) report(`${at}.runScript.${key}`, "runScript has only script and input.");
        }
      }
    });
  };

  // A view inside this screen: a shared view by its key, or this app's own copy of one by its screen.
  let viewParts = 0;
  const checkViewPart = (path, node, variables) => {
    viewParts += 1;
    if (viewParts === LIMITS.views + 1) report(base, `At most ${LIMITS.views} views per screen.`);
    if (variables.row || variables.form) return report(path, "a view can't sit in a table row or a form.");
    if (Boolean(node.view) === Boolean(node.screen)) return report(path, "a view part names one view, or one screen copied from a view.");
    let declared = {};
    if (node.screen) {
      if (!screens[node.screen]?.copiedFrom) return report(`${path}.screen`, `"${node.screen}" isn't a screen copied from a view.`);
      declared = screens[node.screen].params || {};
    } else if (views) {
      const view = views.find((entry) => entry.key === node.view);
      if (!view) {
        const keys = views.map((entry) => entry.key);
        return report(`${path}.view`, `there is no view "${node.view}".${closest(node.view, keys)} Views: ${keys.join(", ") || "none"}.`);
      }
      declared = view.params || {};
    }
    if (node.params !== undefined && (typeof node.params !== "object" || Array.isArray(node.params) || node.params === null)) {
      return report(`${path}.params`, 'is an object of values or formulas, e.g. { "customer": "=params.id" }.');
    }
    if (node.screen || views) {
      for (const name of Object.keys(node.params || {})) {
        if (!declared[name]) report(`${path}.params.${name}`, `this view has no parameter "${name}".`);
      }
      for (const name of Object.keys(declared)) {
        if (!(name in (node.params || {}))) report(`${path}.params`, `this view needs "${name}".`);
      }
    }
    for (const [name, value] of Object.entries(node.params || {})) formula(`${path}.params.${name}`, value, variables, "string");
  };

  let count = 0;
  const fabs = [];
  const checkNodes = (path, nodes, variables, depth) => {
    if (nodes === undefined) return;
    if (!Array.isArray(nodes)) return report(path, "must be a list of parts.");
    nodes.forEach((node, index) => checkNode(pieceAt(node, `${path}[${index}]`, pieceNames), node, variables, depth));
  };

  const checkNode = (path, node, variables, depth) => {
    count += 1;
    if (count === LIMITS.nodes + 1) report(base, `At most ${LIMITS.nodes} parts per screen.`);
    if (depth > LIMITS.depth) return report(path, `Parts nest at most ${LIMITS.depth} deep.`);
    const allowed = catalog[node?.type];
    if (!allowed) return ["records", "record"].includes(node?.type) ? undefined : report(path, `"${node?.type}" isn't a known part. Parts: records (a ready-made piece showing a table's records), ${Object.keys(catalog).join(", ")}.`);
    for (const [key, value] of Object.entries(node)) {
      if (key === "type") continue;
      if (key === "class") {
        // Names for the app's own CSS (its `style`): "class": "hero card" is .x-hero and .x-card.
        if (typeof value !== "string" || !/^[a-z][a-z0-9-]*(\s+[a-z][a-z0-9-]*)*$/u.test(value.trim())) {
          report(`${path}.class`, 'is one or more names for the app\'s CSS, like "hero" or "hero wide" (a–z, 0–9, -).');
        }
        continue;
      }
      if (key !== "showIf" && !allowed.includes(key)) {
        report(`${path}.${key}`, `"${key}" isn't a setting of ${node.type}.`);
        continue;
      }
      if (["label", "value", "title"].includes(key) && value !== null && typeof value === "object") {
        report(`${path}.${key}`, "must be words, a number, or a formula.");
        continue;
      }
      if (isBoard(node) && ROW_FORMULAS.includes(key)) continue; // over the card's record: checkBoard
      if (node.type === "table" && key === "groupBy") continue; // over the row: below
      if ((node.type === "list" || node.type === "chips" || node.type === "select" || SHOWN_RECORDS.has(node.type)) && key !== "rows") continue; // over the row: checkList, checkChips, checkSelect, checkShownRecords
      if (CHOICES[key] && !isFormula(value) && !CHOICES[key].includes(value)) {
        report(`${path}.${key}`, key === "icon" ? ICON_REFUSAL : `must be one of: ${CHOICES[key].join(", ")}.`);
      }
      if (typeof value === "string") formula(`${path}.${key}`, value, variables, BOOLEAN_SETTINGS.has(key) ? "bool" : node.type === "progress" && key !== "label" ? "a number" : null);
    }
    if (node.type === "view") checkViewPart(path, node, variables);
    if (LOOK_PARTS[node.type]) checkLookPart(path, node, report);
    if (node.type === "progress" && typeof node.value !== "number" && !isFormula(node.value)) report(`${path}.value`, 'is how far along it is: a number, or a formula giving one, such as "=data.course.done".');
    if (node.type === "progress" && node.max !== undefined && !(node.max > 0) && !isFormula(node.max)) report(`${path}.max`, "is a number over 0 (100 unless it says), or a formula giving one.");
    if (node.type === "input") checkInput(path, node, { report, checkSteps, variables, onlyShows, screenData, screenState });
    if (node.type === "grid" && (!Number.isInteger(node.columns) || node.columns < 1 || node.columns > 4)) {
      report(`${path}.columns`, "must be 1 to 4.");
    }
    if (node.type === "button") checkSteps(`${path}.do`, node.do, variables);
    if (node.type === "table") {
      const table = records(node.rows, "list", `${path}.rows`);
      const rowsQuery = screenData[DATA_REFERENCE.exec(String(node.rows || ""))?.[1]];
      const scriptRows = fromScript(rowsQuery);
      // A script's rows, and a totals query's groups, take a tap, row buttons and a swipe that hand the row's fields to a
      // script (D-166), as the server runs them.
      if (scriptRows || rowsQuery?.groupBy) checkScriptRowSteps(path, node, report, { grouped: Boolean(rowsQuery?.groupBy) });
      const rowVariables = table ? { ...variables, row: celSchema(table) } : scriptRows ? { ...variables, row: "map" } : variables;
      if (table) rowTables.set(rowVariables.row, table);
      if (node.columns !== undefined && !Array.isArray(node.columns)) report(`${path}.columns`, "must be a list of columns.");
      (Array.isArray(node.columns) ? node.columns : []).forEach((column, index) => {
        if (typeof column?.label !== "string") report(`${path}.columns[${index}].label`, "needs a label.");
        formula(`${path}.columns[${index}].value`, column?.value, rowVariables);
        if (column?.display !== undefined && column.display !== "chip") report(`${path}.columns[${index}].display`, "can only be chip.");
      });
      checkSteps(`${path}.onRowClick`, node.onRowClick, rowVariables);
      checkNodes(`${path}.rowActions`, node.rowActions, rowVariables, depth + 1);
      // A search box over the list's text fields: true, or its own label.
      if (node.search !== undefined && node.search !== true && node.search !== false && typeof node.search !== "string") {
        report(`${path}.search`, 'is true, or the search box\'s label such as "Find a contact".');
      }
      if (node.search && (scriptRows || !table)) report(`${path}.search`, "only a list of a table's records can be searched.");
      // Headings (D-165): a formula of the row, the rows under each value in their own order.
      if (node.groupBy !== undefined) {
        if (!isFormula(node.groupBy)) report(`${path}.groupBy`, 'is a formula of the row giving its heading, such as "=row.aisle".');
        else formula(`${path}.groupBy`, node.groupBy, rowVariables);
      }
      if (node.swipe !== undefined) checkSwipe(`${path}.swipe`, node.swipe, { report, checkSteps, rowVariables, icons: ICONS });
      // What it says when it has no rows (D-167), always given (D-173); a lines part's table is the platform's own.
      if (node.empty !== undefined) checkEmpty(`${path}.empty`, node.empty, report);
      // A table has its empty words, and compares figures: things to tick or open are a list (D-173, screenShape.js).
      if (!onlyShows && !LINES_TABLES.has(node)) {
        checkOwnTable(path, node, screen, { report, table, typeOf: (value) => checkFormula(rowVariables, value, functions).type });
      }
    }
    if (node.type === "list" && node.empty === undefined && !onlyShows) report(`${path}.empty`, emptyNeeded("list"));
    if (node.type === "list" || node.type === "chips" || node.type === "select" || SHOWN_RECORDS.has(node.type)) checkRowPart(path, node, { report, checkSteps, formula, records, screenData, rowTables, variables, onlyShows, icons: ICONS, scripts, screenState });
    // Chips are for a few choices (D-283): more than MOST_CHOICES of a choice field is a select. Other rows are counted when the
    // Builder's save loads them (builderTools.js).
    const chipCount = node.type === "chips" ? knownChipCount(node, screenData, tableNamed) : null;
    if (chipCount && chipCount.count > MOST_CHOICES) report(path, tooManyChips({ count: chipCount.count, source: `"${chipCount.field}" has`, rows: node.rows, option: node.label }));
    if (node.type === "fab") {
      checkFab(path, node, { report, checkSteps, variables });
      fabs.push(path);
      if (depth > 1) report(path, "a FAB floats over its screen: put it in the screen's own content, not inside another part.");
    }
    if (isBoard(node)) {
      const totalled = Boolean(screenData[DATA_REFERENCE.exec(String(node.rows || ""))?.[1]]?.groupBy);
      const table = totalled ? null : records(node.rows, "list", `${path}.rows`);
      const rowVariables = boardRow(variables, table);
      if (table) rowTables.set(rowVariables.row, table);
      checkBoard(path, node, { table, report, formula, rowVariables });
      checkSteps(`${path}.onClick`, node.onClick, rowVariables);
    }
    if (node.type === "totals" || node.type === "chart") {
      const name = DATA_REFERENCE.exec(String(node.rows || ""))?.[1];
      const query = name && screenData[name];
      if (fromScript(query)) return; // the script returns [{ label, value }]
      if (!query?.groupBy) {
        report(`${path}.rows`, "must name a query with groupBy or a script.");
      } else if (node.measure === "total" && !query.sum && !query.avg) {
        report(`${path}.measure`, "total needs a query with sum or avg; use count otherwise.");
      }
    }
    if (node.type === "form") {
      // An edit form names a single-record query; a create form names a table and starts empty.
      if (Boolean(node.record) === Boolean(node.table)) {
        report(path, "a form needs exactly one of record (to edit) or table (to add a new record).");
      }
      const table = node.table
        ? tableNamed(node.table) || (named.has(`${path}.table`) ? null : (report(`${path}.table`, "needs an existing table."), null))
        : node.record
          ? records(node.record, "record", `${path}.record`)
          : null;
      if (table) {
        const formVariables = { ...variables, form: { ...celSchema(table), valid: "bool", changed: "bool", values: "map" } };
        if (node.fields !== undefined && !Array.isArray(node.fields)) report(`${path}.fields`, 'is a list of the fields the form shows, each a field\'s name or { "field": "<name>", … }.');
        (Array.isArray(node.fields) ? node.fields : []).forEach((entry, index) => {
          const item = typeof entry === "string" ? { field: entry } : entry;
          if (!isObject(item)) return report(`${path}.fields[${index}]`, 'is a field\'s name, or { "field": "<name>", … }.');
          for (const key of ["showIf", "required"]) formula(`${path}.fields[${index}].${key}`, item[key], formVariables, "bool");
          // A form's own name for a field ("Aisle" for a shared list's Group), its hint and its suffix: plain words.
          checkFormFieldWords(`${path}.fields[${index}]`, item, report);
          // Left out of what the app's bot is shown of the screen (D-147).
          if (item.private !== undefined && typeof item.private !== "boolean") report(`${path}.fields[${index}].private`, "is true to leave the field out of what the app's bot is shown of the screen.");
          // Started at the value the last record was added with, on this device (D-198); an edit form shows the record's.
          if (item.remember !== undefined && item.remember !== true) report(`${path}.fields[${index}].remember`, "is true to start the field of a form adding a record at the value the last one was added with.");
          // A link field's choices (D-144): one of the screen's lists of the table it links to, never its totals.
          const list = item.choices === undefined ? null : screenData[DATA_REFERENCE.exec(String(item.choices))?.[1]];
          const link = table.fields.find((field) => !field.obsolete && field.key === item.field && field.type === "link");
          if (item.choices !== undefined && !(list?.from && !list.groupBy && link && tableNamed(list.from)?.id === link.options?.target)) report(`${path}.fields[${index}].choices`, 'is "=data.<list>", a list query of this screen over the table the link field picks from.');
        });
        checkNodes(`${path}.buttons`, node.buttons, formVariables, depth + 1);
        if (node.onSubmit !== undefined) checkOnSubmit(`${path}.onSubmit`, node.onSubmit, node.table ? table : null, { report, formula, variables });
      }
    }
    if (node.type === "dialog" && (typeof node.key !== "string" || !node.key)) {
      report(`${path}.key`, "a dialog needs a key, used by openDialog.");
    }
    if (node.type === "tabs") {
      if (!Array.isArray(node.tabs) || !node.tabs.length) report(`${path}.tabs`, "needs at least one tab.");
      (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, index) => {
        if (typeof tab?.title !== "string") report(`${path}.tabs[${index}].title`, "needs a title.");
        checkNodes(`${path}.tabs[${index}].content`, tab?.content, variables, depth + 1);
      });
    }
    if (node.content) checkNodes(`${path}.content`, node.content, variables, depth + 1);
  };
  checkNodes(`${base}.content`, screen.content, pageVariables, 1);
  if (fabs.length > 1) report(fabs[1], "a screen has at most one FAB: its one main action.");
  if (!onlyShows) checkButtonWalls(base, screen.content, report); // a choice among many is a select (D-283)
  checkPageLayout(base, screen.content, report);
  // The screen's title in its top bar (D-167): words, or a formula of the screen's values and records.
  if (typeof screen.title === "string") formula(`${base}.title`, screen.title, pageVariables);
}

// How many words make a page's first line an explanation rather than a short guiding line (D-194): more than the
// longest a library template opens with (25), as the Builder's 30-word "Ready = …, Drafted = …" key was.
const EXPLANATION_WORDS = 26;

/**
 * A page doesn't open with a paragraph of explanation (D-194, the Builder's guide): what the app is for is its brief,
 * and what a status means is its chip. A short guiding line ("Your shops, in the order you usually go.") is fine.
 */
function checkPageLayout(base, content, report) {
  const [first] = Array.isArray(content) ? content : [];
  const words = typeof first?.value === "string" && !first.value.startsWith("=") ? first.value.trim().split(/\s+/u).length : 0;
  if (first?.type === "text" && (!first.size || first.size === "body") && words >= EXPLANATION_WORDS) {
    report(`${base}.content[0]`, "a page doesn't open with an explanation: say what the app is for in its brief, and let the page start with its content.");
  }
}

/** A view as a bot writes it (params, state, data, content, style), in the one-screen form it's stored in. */
export function viewDefinition(view) {
  const { style, ...screen } = view;
  return { home: "main", screens: { main: screen }, ...(style ? { style } : {}) };
}

/** A stored view's one screen and style, as a bot reads them. */
export function viewBody(definition) {
  return { ...definition?.screens?.main, ...(definition?.style ? { style: definition.style } : {}) };
}

/** The save check for a view (D-55): only parts that show things, and places named from the view's top. */
export function checkView(view, tables) {
  if (!view || typeof view !== "object" || Array.isArray(view)) {
    return [{ path: "", message: "A view is an object with data and content." }];
  }
  const errors = Object.keys(view)
    .filter((key) => !VIEW_SETTINGS.has(key))
    .map((key) => ({ path: key, message: `"${key}" isn't a setting of a view. A view has one screen: ${[...VIEW_SETTINGS].join(", ")}.` }));
  if (!Array.isArray(view.content) || !view.content.length) errors.push({ path: "content", message: "A view needs at least one part." });
  const checked = checkApp(viewDefinition(view), tables, { bots: [], scripts: [], readOnly: true });
  return [...errors, ...checked.map((error) => ({ ...error, path: error.path.replace(/^screens\.main\.?/u, "") }))];
}
