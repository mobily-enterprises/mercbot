import { ME, VISITOR, celSchema, formulaChecker, isFixedFormula, isFormula } from "./formulas.js";
import { calculatedFormulas, calculatedFrom, isCalculated, isSequence, storedFieldIds } from "./calculated.js";
import { isDayRollup } from "./dayRollups.js";
import { isLookup } from "./lookups.js";
import { isMultiple } from "./multiple.js";
import { DATA_REFERENCE, closest, dialogRows, fieldsIn, formFieldKey, isFormHeading, isObject, openedDialog, toIds } from "./definitions.js";
import { callProblem, checkNamedFormulas, filterCallProblem, functionsForCheck, knownCalls } from "./namedFormulas.js";
import { checkVisitorAccess } from "./visitorAccess.js";
import { LINES_TABLES, checkLines, expandLines } from "./lines.js";
import { LIBRARY_PARTS, LOOK_PARTS, PIECE_ORIGINS, checkLookPart, expandApp, pieceAt, pieceNamed, piecedScreen, refuseOverlappingScreens } from "./library.js";
import { checkFreeFields, freeFormEntries, freeFormTable, isFreeForm } from "./freeForms.js";
import { checkOnSubmit } from "./onSubmit.js";
import { APP_ICON_NAMES, ICON_REFUSAL } from "./appIcons.js";
import { openable, webAddress } from "./addresses.js";
import { checkComputer } from "./computerCheck.js";
import { checkBrief } from "./botBrief.js";
import { checkAppTests } from "./appTests.js";
import { refuseFormulaBodges } from "./bodges.js";
import { BOARD_CATALOG, BOARD_READ_ONLY, ROW_FORMULAS, boardRow, checkBoard, isBoard } from "./boards.js";
import { calculatedOrder, compileWhere, idsOnlyMatched } from "./where.js";
import { everyProblem } from "./rhythm.js";
import { CHIP_TONES, EMPTY_WORDS, SHOWN_RECORDS, checkEmpty, checkFab, checkFormFieldWords, checkFormHeading, checkInput, checkRowPart, checkScriptRowSteps, checkSwipe, fromScript } from "./listParts.js";
import { MOST_CHOICES, checkButtonWalls, checkSegmented, knownChipCount, tooManyChips } from "./choices.js";
import { STATE_TYPES, isStateDate, multipleSelectBinds, splitMultiple } from "./screenState.js";
import { CALLOUT_TONES, TEXT_FORMATS, TEXT_TONES, checkCallout, checkCode, checkTextPart } from "./richText.js";
import { TIMER_SETTINGS, checkTimer } from "./timer.js";
import { BAR_UNDOES, PANE_CATALOG, SETTINGS_ON_SCREEN, SETTINGS_SCREEN, checkMaterialParts, checkNavigationShape, checkOnePurpose, checkOwnTable, checkScreenPlaces, checkSpacers, emptyNeeded } from "./screenShape.js";

export { withCopies } from "./viewCopies.js";

// The save check (D-35): an app is saved only when every part, setting, table, field, screen and
// formula is known and well typed, and every list filter can become SQL. Errors name the exact
// place, so the Builder can fix them. The definition here uses names, as the Builder writes it.
const CATALOG = {
  row: ["content"],
  grid: ["columns", "content"],
  // A section title's icon, beside its words; `format: "markdown"` and `tone: "muted"` (D-334, richText.js).
  text: ["value", "size", "icon", "format", "tone"],
  chip: ["value", "tone"],
  spacer: [],
  button: ["label", "icon", "emphasis", "disabled", "do", "confirm"],
  // A quick-add box (D-165): `onEnter` adds what was typed; `suggest` offers a list's titles; `hint` and `suffix` (D-170).
  // A box setting one stored value (listParts.js): it shows `value` and saves what was typed with `onSave`. A box keeping
  // a date, a yes/no or a choice of its `options` in a screen value (D-334, screenInputs.js).
  input: ["bind", "label", "icon", "inputType", "onEnter", "suggest", "hint", "suffix", "value", "onSave", "step", "options"],
  // `groupBy` heads the rows by a formula of the row; `swipe` is a row's left swipe (and its button), with Undo (D-165).
  table: ["rows", "columns", "onRowClick", "rowActions", "search", "groupBy", "swipe", "empty"],
  // Material 3's list, filter chips and FAB (D-167, listParts.js): an item's tap opens it; its checkbox and its trailing
  // button or menu run their own steps; chips pick several things; a FAB is the screen's one main action.
  // `select`: its rows picked together, its actions run once on them all (D-334, selectMany.js).
  list: ["rows", "title", "supporting", "overline", "leading", "colour", "life", "trailing", "onOpen", "groupBy", "swipe", "order", "select", "empty"],
  // `menu`, a records piece's filter's (library.js): past MOST_CHOICES rows the platform draws them as a select so named.
  chips: ["rows", "label", "selected", "do", "menu"],
  // A select (D-283, choices.js): one line opening a menu of its rows, what's picked kept in a text screen value, several
  // in a list one with `multiple`; for choosing among more than chips hold.
  select: ["rows", "label", "bind", "option", "value", "multiple"],
  // A segmented button (Material 3, choices.js): one of two to five options chosen on a screen, kept in a text screen value,
  // its group named by its label.
  segmented: ["label", "bind", "options"],
  fab: ["label", "icon", "do"],
  field: ["label", "value", "icon", "hideEmpty"],
  form: ["record", "table", "fields", "buttons", "onSubmit"],
  // `empty`: what its empty state says, under the platform's icon, as a list's does.
  totals: ["label", "rows", "empty"],
  chart: ["label", "kind", "rows", "measure", "empty"],
  progress: ["value", "max", "label"], // a progress bar (D-143): `value` out of `max`, 100 unless it says
  // A callout around its words or its parts, and a block of code with Copy (D-334, richText.js).
  callout: ["tone", "icon", "value", "content"],
  code: ["value", "language"],
  // A timer counting up from a moment or down to one, held still at its stop (D-334, timer.js).
  timer: TIMER_SETTINGS,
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
  ...Object.fromEntries(["row", "grid", "text", "chip", "spacer", "field", "totals", "chart", "progress", "callout", "code", "timer", "tabs"].map((type) => [type, CATALOG[type]])),
  input: ["bind", "label", "icon", "inputType", "options"],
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
const STEPS = ["go", "create", "update", "markObsolete", "notify", "celebrate", "openDialog", "closeDialog", "askBot", "runScript", "set", "if", "open", "copy", "share"];
// The steps that only show something or happen on the person's own device (D-334: an address opened, words copied or
// shared), which a public screen may take.
const SHOWING_STEPS = ["notify", "celebrate", "openDialog", "closeDialog", "set", "open", "copy", "share"];
// The icons a screen's parts may show (D-307): the platform's own part icons first, then every app icon, so a
// screen can show a bin, a plate or anything an app's tile can wear.
export const PART_ICONS = Object.freeze(["search", "edit", "back", "save", "add", "open", "check", "close", "person", "mail", "phone", "calendar", "week", "chart", "star", "cart", "box", "shop", "tag", "kitchen", "hourglass", "done", "unlock", "lock", "money", "clock", "place", "notes", "document", "picture", "alert", "idea"]);
export const ICONS = Object.freeze([...new Set([...PART_ICONS, ...APP_ICON_NAMES])]);
const CHOICES = {
  size: ["headline", "title", "body", "small"],
  tone: CHIP_TONES,
  // Material 3's button styles: filled, tonal and text (a button that says none is text too).
  emphasis: ["primary", "secondary", "subtle"],
  icon: ICONS,
  inputType: ["text", "number", "money", "date", "datetime", "yesno", "choice"],
  kind: ["bar", "line", "pie"],
  measure: ["count", "total"]
};
// A part's own choices for a setting others share (D-334): a text's tone and format, a callout's tone.
const PART_CHOICES = { text: { tone: TEXT_TONES, format: TEXT_FORMATS }, callout: { tone: CALLOUT_TONES } };
const BOOLEAN_SETTINGS = new Set(["showIf", "disabled", "required"]);
// The type a part's own formula settings give: a progress bar's numbers, a timer's moments (as a datetime field reads).
const PART_FORMULA_TYPES = { progress: { value: "a number", max: "a number" }, timer: { from: "string", to: "string", stop: "string" } };
// The name of a list in a script's answer that a query picks (`{ of, pick }`).
const PICKED_LIST = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/u;
const KEY = /^[a-z][a-z0-9_-]{0,63}$/u;
export const LIMITS = { screens: 40, nodes: 400, depth: 12, queries: 12, views: 6, rows: 100 };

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
  if (!(Object.hasOwn(screens, definition.home) && isObject(screens[definition.home]))) report("home", `"${definition.home ?? ""}" must name one of the screens: ${screenKeys.join(", ")}.`);
  if (screens[definition.home]?.copiedFrom) report("home", "a copy of a view can't be the app's first screen.");
  // The platform's Settings page has the address /apps/<app>/settings (D-168): no screen of the app's own takes it.
  if (Object.hasOwn(screens, "settings")) report("screens.settings", SETTINGS_SCREEN);
  // A screen is a setting by its navigation item alone (D-327): one marked itself reached no Settings page.
  for (const key of screenKeys) if (screens[key] && Object.hasOwn(screens[key], "settings")) report(`screens.${key}.settings`, SETTINGS_ON_SCREEN);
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
  // The Builder's own named formulas give no choice's look nor a date's words by hand (D-334): its parts do.
  if (before !== undefined) refuseFormulaBodges(definition, before, { tables: live, icons: ICONS, report });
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
    if (isObject(running)) {
      checkOnePurpose(`screens.${screenKey}`, running, { report });
      if (!running.copiedFrom) checkMaterialParts(`screens.${screenKey}`, running, { report });
      if (!running.copiedFrom && !readOnly) checkSpacers(`screens.${screenKey}`, running, { report });
    }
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
    } else if (!SHOWING_STEPS.includes(kind)) {
      report(
        at,
        "on a public screen, steps can go, notify, open or close a dialog, set a screen value, open an address, copy, share, or save a form; never ask a bot or mark records obsolete."
      );
    }
  });
  const nodes = (path, list, form = null) => (list || []).forEach((node, index) => {
    const at = `${path}[${index}]`;
    if (node?.type === "input") {
      steps(`${at}.onEnter`, node.onEnter, form);
      return steps(`${at}.onSave`, node.onSave, form);
    }
    if (node?.type === "view") report(at, "a public screen can't show a view yet.");
    // A list, chips, cards, a gallery and a feed show and act on a home's records as its people do (D-177): a visitor
    // reads a table, as records pieces of those kinds are refused too.
    if (["list", "chips", "cards", "gallery", "feed"].includes(node?.type)) return report(at, `a ${node.type} part is for the home's people: a public screen can't have one yet; use a table.`);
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

/** The name of the link a lookup (D-334) reads through, whether its table has fields by ids (a server's) or by names. */
const lookupLink = (table, field) =>
  table.fields.find((entry) => entry.id === field.options?.link || entry.key === field.options?.link)?.key ?? "its link";

/** The keys of the dialogs among parts, in tabs and parts holding parts too. */
function dialogKeysIn(nodes, dialogs = new Set()) {
  (Array.isArray(nodes) ? nodes : []).forEach((node) => {
    if (node?.type === "dialog" && node.key) dialogs.add(node.key);
    dialogKeysIn(node?.content, dialogs);
    (Array.isArray(node?.tabs) ? node.tabs : []).forEach((tab) => dialogKeysIn(tab?.content, dialogs));
  });
  return dialogs;
}

/**
 * Why a query setting can't name a calculated field (D-78): filters, sorting and grouping run in the
 * database, where it isn't stored.
 */
function calculatedRefusal(table, name, doing) {
  const field = table.fields.find((entry) => !entry.obsolete && entry.key === name);
  if (isLookup(field)) {
    // A lookup (D-334) is filled in from the linked record as records are read.
    return `"${name}" is a lookup, filled in from the record ${lookupLink(table, field)} links to as records are read, and ${doing} runs in the database, where it isn't stored, so it can't use it yet. Use a field this table keeps, or show it in a column.`;
  }
  // A streak or today roll-up (D-334) depends on today, so it is worked out as records are read.
  if (isDayRollup(field)) return `"${name}" is a roll-up worked out for today as records are read, and ${doing} runs in the database, where it isn't stored, so it can't use it. Show it in a column instead.`;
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
      report(`${base}.state.${name}`, "type must be string, double, bool, list or date.");
    } else if (def.type === "date" && def.default !== undefined && def.default !== "" && !isStateDate(def.default)) {
      report(`${base}.state.${name}.default`, 'is a date as "YYYY-MM-DD", such as "2026-12-31", or "" for none.');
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
        return ["number", "money"].includes(field?.type) && !isDayRollup(field) ? null : calculatedRefusal(table, name, "a filter");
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
    if (isFormula(query.sort)) {
      // A records piece's sort menu (D-334, pieceSearch.js) sorts its list by the order picked, a screen value; a query
      // written by hand names its field.
      if (PIECE_ORIGINS.has(query)) formula(`${path}.sort`, query.sort, { state, params }, "string");
      else report(`${path}.sort`, 'is the field the records are sorted by, "-" before it for the largest or latest first; a menu of orders people pick is a records piece\'s "sorts".');
    } else if (typeof query.sort === "string") {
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
      // A record holding several (D-334) would be in several groups at once.
      if (isMultiple(table.fields.find((entry) => !entry.obsolete && entry.key === query.groupBy))) {
        report(`${path}.groupBy`, `"${query.groupBy}" holds several, so records can't be grouped by it: filter by one of them instead ("=me.id in ${query.groupBy}").`);
      }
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
    // The rows picked on a list, in its selection's steps (D-334): the list's table's records, mapped by those steps' variables.
    if (reference === "=rows" && kind === "record" && variables?.rows) return rowTables.get(variables) ?? null;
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
  const dialogs = dialogKeysIn(screen.content);
  // Each dialog opened with its row (D-334): the table of the rows whose steps open it, and the row its parts read.
  const rowDialogs = new Map();
  for (const [key, name] of dialogRows(screen)) {
    const query = screenData[name];
    const table = isObject(query) && query.from && !query.groupBy && !fromScript(query) ? tableNamed(query.from) : null;
    if (!table) continue;
    const row = celSchema(table);
    rowTables.set(row, table);
    rowDialogs.set(key, { table, row });
  }
  // A step opening a dialog: by its key, or `{ "key", "row": "=row" }` with the row its step is on, from a row of a table's
  // records; a dialog opened with its row anywhere is opened with one everywhere, of one table.
  const checkOpenDialog = (at, value, variables) => {
    const key = openedDialog(value);
    if (isObject(value)) for (const name of Object.keys(value)) if (!["key", "row"].includes(name)) report(`${at}.openDialog.${name}`, "openDialog has only key and row.");
    if (!dialogs.has(key)) return report(`${at}.openDialog`, `there is no dialog "${key}" on this screen.`);
    const opened = rowDialogs.get(key);
    if (value?.row === undefined) {
      if (opened) report(`${at}.openDialog`, `the dialog "${key}" opens with its row elsewhere: open it with its row here too, { "openDialog": { "key": "${key}", "row": "=row" } }.`);
      return;
    }
    if (value.row !== "=row") return report(`${at}.openDialog.row`, 'is "=row", the row the step is on.');
    const table = variables?.row ? rowTables.get(variables.row) : null;
    if (!table) return report(`${at}.openDialog.row`, "a dialog opens with its row only from a row's steps: a list's, a table's, cards' or a board's row of a table's records.");
    if (opened && opened.table !== table) report(`${at}.openDialog.row`, `the dialog "${key}" opens with a row of ${opened.table.key} elsewhere: open it from rows of one table.`);
  };

  // A calculated field (D-78) is worked out from the record's other fields, and a sequence field (D-334) numbered by the
  // app as each record is made; a step never sets either.
  const notSettable = (table, values, path) => {
    if (!table || !values || typeof values !== "object") return;
    for (const name of Object.keys(values)) {
      const named = table.fields.find((field) => !field.obsolete && field.key === name);
      if (isCalculated(named)) {
        report(`${path}.${name}`, `"${name}" is a calculated field, worked out from the record's other fields, so a step can't set it.`);
      } else if (isSequence(named)) {
        report(`${path}.${name}`, `"${name}" is a sequence field, numbered by the app as each record is made, so a step can't set it.`);
      }
      if (isLookup(named)) report(`${path}.${name}`, `"${name}" is a lookup, shown from the record ${lookupLink(table, named)} links to, so a step can't set it: change that record.`);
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
        // An update of the rows picked works its set out on each of them, as `row` (D-334).
        const setVariables = value?.record === "=rows" && target ? { ...variables, row: celSchema(target) } : variables;
        if (typeof value?.set === "string") {
          formula(`${at}.update.set`, value.set, setVariables, "map");
        } else {
          for (const [name, setting] of Object.entries(value?.set || {})) formula(`${at}.update.set.${name}`, setting, setVariables);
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
      // An address opened, words copied or shared on the person's device (D-334): an open only of the kinds of address
      // addresses.js names, a share's url only a web page's; a formula's address is checked again as the step runs.
      if (kind === "open") {
        if (typeof value !== "string" || (!isFormula(value) && !openable(value))) report(`${at}.open`, "is an https, http, tel, mailto, sms or geo address, or a formula giving one.");
        else formula(`${at}.open`, value, variables, "string");
      }
      if (kind === "copy") {
        if (typeof value !== "string" || !value.trim()) report(`${at}.copy`, "is the words to copy, or a formula giving them.");
        else formula(`${at}.copy`, value, variables, "string");
      }
      if (kind === "share") {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          report(`${at}.share`, 'is { "text": "<words>", "url"?: "<https address>" }, each words or a formula giving them.');
        } else {
          if (typeof value.text !== "string" || !value.text.trim()) report(`${at}.share.text`, "is the words to share, or a formula giving them.");
          else formula(`${at}.share.text`, value.text, variables, "string");
          if (value.url !== undefined) {
            if (typeof value.url !== "string" || (!isFormula(value.url) && !webAddress(value.url))) report(`${at}.share.url`, "is an https or http address, or a formula giving one.");
            else formula(`${at}.share.url`, value.url, variables, "string");
          }
          for (const key of Object.keys(value)) if (!["text", "url"].includes(key)) report(`${at}.share.${key}`, "share has only text and url.");
        }
      }
      if (kind === "openDialog") checkOpenDialog(at, value, variables);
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

  const checkNode = (path, node, outer, depth) => {
    // A dialog opened with its row (D-334): its parts read that row, as the row's own parts do.
    const opened = node?.type === "dialog" ? rowDialogs.get(node.key) : null;
    const variables = opened ? { ...outer, row: opened.row } : outer;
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
      // A record page's action in the bar offers its own Undo (D-334): its steps, checked below as its do's are.
      if (key === "undo" && BAR_UNDOES.has(node)) continue;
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
      const choices = PART_CHOICES[node.type]?.[key] ?? CHOICES[key];
      if (choices && !isFormula(value) && !choices.includes(value)) {
        report(`${path}.${key}`, key === "icon" ? ICON_REFUSAL : `must be one of: ${choices.join(", ")}.`);
      }
      if (typeof value === "string") formula(`${path}.${key}`, value, variables, BOOLEAN_SETTINGS.has(key) ? "bool" : (PART_FORMULA_TYPES[node.type]?.[key] ?? null));
    }
    if (node.type === "view") checkViewPart(path, node, variables);
    if (LOOK_PARTS[node.type]) checkLookPart(path, node, report);
    if (node.type === "progress" && typeof node.value !== "number" && !isFormula(node.value)) report(`${path}.value`, 'is how far along it is: a number, or a formula giving one, such as "=data.course.done".');
    if (node.type === "progress" && node.max !== undefined && !(node.max > 0) && !isFormula(node.max)) report(`${path}.max`, "is a number over 0 (100 unless it says), or a formula giving one.");
    if (node.type === "text") checkTextPart(path, node, report);
    if (node.type === "callout") checkCallout(path, node, report);
    if (node.type === "code") checkCode(path, node, report);
    if (node.type === "timer") checkTimer(path, node, report);
    if (node.type === "segmented") checkSegmented(path, node, { report, screenState, icons: ICONS });
    if (node.type === "input") checkInput(path, node, { report, checkSteps, variables, onlyShows, screenData, screenState, tableNamed });
    if (node.type === "grid" && (!Number.isInteger(node.columns) || node.columns < 1 || node.columns > 4)) {
      report(`${path}.columns`, "must be 1 to 4.");
    }
    if (node.type === "button") checkSteps(`${path}.do`, node.do, variables);
    if (node.type === "button" && BAR_UNDOES.has(node)) checkSteps(`${path}.undo`, node.undo, variables);
    // A button's `confirm` is the question it asks first (D-140), as a list row's menu item's is: words or a formula (the
    // loop above checks a formula), never empty, which would never ask.
    if (node.type === "button" && node.confirm !== undefined && (typeof node.confirm !== "string" || !node.confirm.trim())) {
      report(`${path}.confirm`, 'is the question asked first, in words or a formula, such as "Remove this item?".');
    }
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
        // A chip column's tone (D-177, amended), as a list row's chip takes it: one of the chip's, or a formula of the row.
        if (column?.tone !== undefined) {
          if (column.display !== "chip") report(`${path}.columns[${index}].tone`, 'colours a chip: give the column "display": "chip" too.');
          else if (isFormula(column.tone)) formula(`${path}.columns[${index}].tone`, column.tone, rowVariables, "string");
          else if (!CHIP_TONES.includes(column.tone)) report(`${path}.columns[${index}].tone`, `is one of ${CHIP_TONES.join(", ")}, or a formula of the row giving one.`);
        }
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
      // What it says with nothing to show (Material 3's empty state, as a list's): plain words, the app's own.
      if (node.empty !== undefined && (typeof node.empty !== "string" || !EMPTY_WORDS.test(node.empty))) {
        report(`${path}.empty`, 'is what it says when it has nothing to show, in plain words (at most 120 characters), such as "No sales yet."');
      }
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
      // An edit form names a single-record query; a create form names a table and starts empty; a form of its own fields
      // (D-334, freeForms.js) names neither and saves no record.
      const free = isFreeForm(node);
      if (free) {
        checkFreeFields(`${path}.fields`, node.fields, report);
      } else if (Boolean(node.record) === Boolean(node.table)) {
        report(path, 'a form needs exactly one of record (to edit) or table (to add a new record), or fields of its own ({ "key", "type", "label" }) that save no record.');
      }
      const table = free
        ? freeFormTable(node)
        : node.table
          ? tableNamed(node.table) || (named.has(`${path}.table`) ? null : (report(`${path}.table`, "needs an existing table."), null))
          : node.record
            ? records(node.record, "record", `${path}.record`)
            : null;
      if (table) {
        const formVariables = { ...variables, form: { ...celSchema(table), valid: "bool", changed: "bool", values: "map" } };
        if (node.fields !== undefined && !Array.isArray(node.fields)) report(`${path}.fields`, 'is a list of the fields the form shows, each a field\'s name or { "field": "<name>", … }.');
        if (Array.isArray(node.fields) && node.fields.length && node.fields.every(isFormHeading)) report(`${path}.fields`, "a form shows at least one field: a heading only names the fields under it.");
        (Array.isArray(node.fields) ? (free ? freeFormEntries(node) : node.fields) : []).forEach((entry, index) => {
          const item = typeof entry === "string" ? { field: entry } : entry;
          if (!isObject(item)) return report(`${path}.fields[${index}]`, 'is a field\'s name, or { "field": "<name>", … }.');
          // A long form's section heading (Material 3's subheader): words over the fields after it, never a field.
          if (isFormHeading(item)) return checkFormHeading(`${path}.fields[${index}]`, item, report);
          for (const key of ["showIf", "required"]) formula(`${path}.fields[${index}].${key}`, item[key], formVariables, "bool");
          // A form's own name for a field ("Aisle" for a shared list's Group), its hint and its suffix: plain words.
          checkFormFieldWords(`${path}.fields[${index}]`, item, report);
          // Left out of what the app's bot is shown of the screen (D-147).
          if (item.private !== undefined && typeof item.private !== "boolean") report(`${path}.fields[${index}].private`, "is true to leave the field out of what the app's bot is shown of the screen.");
          // Started at the value the last record was added with, on this device (D-198); an edit form shows the record's.
          if (item.remember !== undefined && item.remember !== true) report(`${path}.fields[${index}].remember`, "is true to start the field of a form adding a record at the value the last one was added with.");
          // A link field's choices (D-144): one of the screen's lists of the table it links to, never its totals.
          if (free) return; // its choices are its own (freeForms.js)
          const list = item.choices === undefined ? null : screenData[DATA_REFERENCE.exec(String(item.choices))?.[1]];
          const link = table.fields.find((field) => !field.obsolete && field.key === item.field && field.type === "link");
          if (item.choices !== undefined && !(list?.from && !list.groupBy && link && tableNamed(list.from)?.id === link.options?.target)) report(`${path}.fields[${index}].choices`, 'is "=data.<list>", a list query of this screen over the table the link field picks from.');
        });
        checkNodes(`${path}.buttons`, node.buttons, formVariables, depth + 1);
        if (node.onSubmit !== undefined) {
          checkOnSubmit(`${path}.onSubmit`, node.onSubmit, node.table ? table : null, { report, formula, variables: free ? formVariables : variables, free });
        }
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
