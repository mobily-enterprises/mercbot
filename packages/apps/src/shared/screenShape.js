import { isObject, someStep } from "./definitions.js";
import { ME, checkFormula, isFormula } from "./formulas.js";
import { ICON_REFUSAL } from "./appIcons.js";

// Screens that make sense (D-167, Material 3). The platform gives every screen below the top level its back arrow and
// its title, so an app never draws its own; and a screen has one purpose: it shows the record, and its edit and its
// adding happen in dialogs. Pure, for the save check (check.js) and the frame (AppFrame.vue).

/** Why a hand-made back button goes (D-167). */
const BACK_BUTTON = "the platform's back arrow does this: remove the button.";
/**
 * Why a definition's own screen named `settings` is refused (D-168): the platform draws the app's Settings page at
 * that address, listing the screens its navigation marks `"settings": true`.
 */
/** A screen marking itself a setting (D-327): only the navigation item's mark puts a screen on the Settings page. */
export const SETTINGS_ON_SCREEN = 'isn\'t a screen\'s own: a screen goes on the app\'s Settings page when its navigation item says "settings": true. Remove it here and add { "screen": "<this screen>", "label": "…", "icon": "…", "settings": true } to navigation.items.';
export const SETTINGS_SCREEN = 'is the platform\'s own Settings page (/apps/<app>/settings), which lists the screens your navigation marks "settings": true: give this screen another name, and mark it "settings": true in the navigation.';
/** Why a screen holding a form beside another form, or beside a list people change, is refused (D-167). */
export const ONE_PURPOSE = "one purpose a screen (Material 3): show the record, and edit it or add to its lists in dialogs.";

/** A text part's sizes that head a screen. */
const HEADINGS = new Set(["headline", "title"]);
/** Why a screen never starts with a heading (D-173): the top app bar names it. */
export const SCREEN_HEADING =
  'the top app bar names the screen, so a heading never starts it (Material 3): give the screen a "title" (words, or a formula such as "=data.item.name"), which the bar shows, and remove this text. A main screen is named by its navigation item, and a list\'s headings are its groupBy.';

/** The most everyday destinations an app's navigation holds (D-173): a phone's navigation bar has room for five. */
const MOST_DESTINATIONS = 5;
/** The longest label of an everyday destination (D-173), under its icon in the bar and the rail. */
export const DESTINATION_LABEL_MAX = 12;

/**
 * The save check of an app's navigation's size and style (D-173, Material 3's navigation bar and rail): at most five
 * everyday destinations, each named in one or two short words; what's set up once is on the app's Settings page; and the
 * platform picks a bar or a rail by the window (D-168), so a definition never says which.
 */
export function checkNavigationShape(definition, { report, screens = {}, icons = [] }) {
  const navigation = isObject(definition?.navigation) ? definition.navigation : null;
  if (!navigation) return;
  if (navigation.style !== undefined) {
    report(
      "navigation.style",
      'the platform picks the navigation by the window (a bar at the bottom of a phone, a rail on the left wider): leave "style" out.'
    );
  }
  const items = Array.isArray(navigation.items) ? navigation.items : [];
  const everyday = items.map((item, index) => ({ item, index })).filter(({ item }) => isObject(item) && item.settings !== true);
  if (everyday.length > MOST_DESTINATIONS) {
    report(
      "navigation.items",
      `an app's navigation holds at most ${MOST_DESTINATIONS} everyday destinations (a phone's bar has room for five), and this has ` +
        `${everyday.length}: mark the screens set up once, such as shops, units or categories, "settings": true, and the platform ` +
        "lists them on the app's Settings page."
    );
  }
  for (const { item, index } of everyday) {
    if (typeof item.label === "string" && item.label.trim().length > DESTINATION_LABEL_MAX) {
      report(
        `navigation.items[${index}].label`,
        "is the destination's name under its icon in the navigation bar and rail: one or two short words, at most " +
          `${DESTINATION_LABEL_MAX} characters, such as "Shop run" (the screen's "title" can say more).`
      );
    }
  }
  items.forEach((item, index) => {
    if (!isObject(item)) {
      report(`navigation.items[${index}]`, 'is a destination of the navigation: { "screen": "<a screen>", "label": "<its name>", "icon": "<an icon>" }.');
      return;
    }
    if (!(Object.hasOwn(screens, item.screen) && isObject(screens[item.screen]))) report(`navigation.items[${index}].screen`, `screen "${item.screen}" doesn't exist.`);
    if (screens[item.screen]?.copiedFrom) report(`navigation.items[${index}].screen`, "a copy of a view shows inside a screen, not on its own.");
    if (typeof item.label !== "string" || !item.label.trim()) report(`navigation.items[${index}].label`, "needs a label.");
    if (item.icon !== undefined && !icons.includes(item.icon)) report(`navigation.items[${index}].icon`, ICON_REFUSAL);
    // The app's own Settings (D-165, D-168): listed on the platform's Settings page, apart from its everyday screens.
    if (item.settings !== undefined && typeof item.settings !== "boolean") {
      report(`navigation.items[${index}].settings`, "is true to list this screen on the app's Settings page, apart from its everyday screens.");
    }
    if (item.showIf !== undefined) checkNavigationShowIf(`navigation.items[${index}].showIf`, item.showIf, report);
  });
}

// Who a navigation item is for: the navigation shows before any screen's data or values, so its formula sees `me` alone.
const NAVIGATION_ME = { me: ME };
const NAVIGATION_SHOW_IF = 'sees only who is using the app, `me` (me.id, me.name, me.role: "owner", "admin" or "member"), such as =me.role != "member"';

/** The save check of a navigation item's `showIf`: true or false from `me` alone, so an item shows only to the roles it's for. */
function checkNavigationShowIf(path, value, report) {
  if (!isFormula(value)) return report(path, `is a formula that ${NAVIGATION_SHOW_IF}.`);
  const result = checkFormula(NAVIGATION_ME, value);
  if (result.error) report(path, `${NAVIGATION_SHOW_IF}: ${result.error}`);
  else if (result.type !== "bool" && result.type !== "dyn") report(path, `must be true or false, but this formula gives ${result.type}.`);
}

/** The top-level screens: the app's first screen and those in its navigation, its Settings ones included. */
export function topLevelScreens(definition) {
  const items = Array.isArray(definition?.navigation?.items) ? definition.navigation.items : [];
  return new Set([definition?.home, ...items.map((item) => item?.screen)].filter((key) => typeof key === "string"));
}

/** Every `go` step anywhere in a value (an `if`'s branches included), with its place. */
function goSteps(value, path, found = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => goSteps(item, `${path}[${index}]`, found));
  } else if (isObject(value)) {
    if (isObject(value.go) && typeof value.go.screen === "string") found.push({ go: value.go, path });
    for (const [key, child] of Object.entries(value)) goSteps(child, `${path}.${key}`, found);
  }
  return found;
}

/** Whether steps open a screen (a `go`, an `if`'s branches included). */
const goesToAScreen = (steps) => goSteps(steps, "steps").length > 0;

/**
 * How far each screen is from the top level, following the `go`s that open screens: 0 for the top level, 1 for what
 * they open, and so on; a screen nothing reaches isn't there.
 */
function depthsFrom(top, openers) {
  const depths = new Map([...top].map((key) => [key, 0]));
  const opens = new Map();
  for (const [opened, from] of openers) for (const key of from) opens.set(key, [...(opens.get(key) || []), opened]);
  const queue = [...top];
  while (queue.length) {
    const key = queue.shift();
    for (const next of opens.get(key) || []) {
      if (depths.has(next)) continue;
      depths.set(next, depths.get(key) + 1);
      queue.push(next);
    }
  }
  return depths;
}

/** For each screen, the screens whose steps open it (a `go` to it). */
function openersOf(screens) {
  const openers = new Map();
  for (const [key, screen] of Object.entries(isObject(screens) ? screens : {})) {
    for (const { go } of goSteps(screen?.content, "content")) {
      if (go.screen === key) continue;
      if (!openers.has(go.screen)) openers.set(go.screen, new Set());
      openers.get(go.screen).add(key);
    }
  }
  return openers;
}

/**
 * Whether a `go` only goes back: with nothing but this screen's own params, each under its own name or handed back under
 * the name `handed` says the screen it goes to gave it when it opened this one (an item's `id` opening its place as
 * `item`, so `{ "id": "=params.item" }` returns to that same item).
 * @param {any} go
 * @param {any} screen
 * @param {Array<Record<string, unknown>>} handed The params of the `go`s from the screen gone to that open this one.
 */
function onlyBack(go, screen, handed) {
  const params = isObject(go.params) ? go.params : {};
  const own = (name) => isObject(screen?.params) && Object.hasOwn(screen.params, name);
  return Object.entries(params).every(([name, value]) => {
    const from = /^=params\.(\w+)$/u.exec(String(value))?.[1];
    return Boolean(from) && own(from) && (from === name || handed.some((opening) => opening[from] === `=params.${name}`));
  });
}

/** The buttons of a list of parts (a FAB too), anywhere in it, with their places. */
function buttonsIn(nodes, path, found = []) {
  (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!isObject(node)) return;
    const at = `${path}[${index}]`;
    if (node.type === "button" || node.type === "fab") found.push({ node, path: at });
    buttonsIn(node.content, `${at}.content`, found);
    buttonsIn(node.buttons, `${at}.buttons`, found);
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => buttonsIn(tab?.content, `${at}.tabs[${tabIndex}].content`, found));
  });
  return found;
}

/** What the save check says of a screen below the top level that doesn't say where it sits. */
export const NO_PARENT = `has no "parent": below the top level every screen names the screen it sits under, which the app's navigation and the Builder follow to know where it is (a lesson's parent is the screen listing it). Give the screen its parent's params too: a parent opens with them.`;

/**
 * The save check of screens' titles, parents and back buttons (D-167). `title` is words or a formula (checked with
 * the screen's own formulas); `parent` names another screen it sits under, which the app's model of its screens and
 * the save check read (the shell's Up follows where the screen was opened from, else the app's first screen), and
 * whose params this screen has. A button below the top level whose
 * one step goes to its parent, or to a screen nearer the top level that opens it, is what the back arrow does (an edit
 * screen's Save going back to its record opens the record too, yet the record's Edit is no way back). `definition` is
 * the app as it runs, its records pieces expanded; `placeOf(node, path)` names a part a piece made where the piece wrote it.
 * `parents: false` leaves out NO_PARENT, for a save that moves no screen on an app saved before D-211 (checkApp).
 */
export function checkScreenPlaces(definition, { report, icons = [], readOnly = false, parents = true, placeOf = (_node, path) => path }) {
  // An action's icon never means a destination too (Material 3).
  checkActionIcons(definition, { report });
  const screens = isObject(definition?.screens) ? definition.screens : {};
  const top = topLevelScreens(definition);
  // Which screens are the top level is known only once the first screen and the navigation are right; until then
  // their own messages say what to fix, and no screen is told it lacks a parent because of them.
  const items = Array.isArray(definition?.navigation?.items) ? definition.navigation.items : [];
  const placesKnown = parents && isObject(screens[definition?.home]) && !screens[definition.home].copiedFrom && items.every((item) => isObject(item) && isObject(screens[item.screen])) && !Object.hasOwn(screens, "settings");
  const openers = openersOf(screens);
  const depths = depthsFrom(top, openers);
  for (const [key, screen] of Object.entries(screens)) {
    if (!isObject(screen)) continue;
    const base = `screens.${key}`;
    // Its supporting pane and bar actions (D-170), in its own content; a view's copy has neither.
    if (!screen.copiedFrom) checkPanes(base, screen, { report, icons, placeOf });
    // The bar names the screen (D-173): a heading as its first part repeats or replaces its title. A public screen is
    // shown without the app's bar, and a view inside a screen, so their own headings stay.
    const [first] = Array.isArray(screen.content) ? screen.content : [];
    if (!readOnly && !screen.copiedFrom && screen.public !== true && isObject(first) && first.type === "text" && HEADINGS.has(first.size)) {
      report(`${base}.content[0]`, SCREEN_HEADING);
    }
    if (screen.title !== undefined && (typeof screen.title !== "string" || !/^\S.{0,79}$/su.test(screen.title))) {
      report(`${base}.title`, 'is the screen\'s title in its top bar: words (at most 80 characters), or a formula such as "=data.item.name".');
    }
    if (screen.parent !== undefined) {
      const parent = typeof screen.parent === "string" ? screens[screen.parent] : null;
      if (top.has(key)) {
        report(`${base}.parent`, "a screen in the navigation has no back arrow, so it has no parent: leave parent out.");
      } else if (!isObject(parent) || screen.parent === key) {
        report(`${base}.parent`, `must name another screen of this app, where its back arrow goes: ${Object.keys(screens).filter((name) => name !== key).join(", ")}.`);
      } else if (parent.copiedFrom) {
        report(`${base}.parent`, "a copy of a view shows inside a screen, not on its own.");
      } else {
        const own = isObject(screen.params) ? screen.params : {};
        const missing = Object.keys(isObject(parent.params) ? parent.params : {}).filter((name) => !Object.hasOwn(own, name));
        if (missing.length) report(`${base}.parent`, `"${screen.parent}" needs ${missing.map((name) => `"${name}"`).join(", ")}, which this screen doesn't have: a parent opens with this screen's own params.`);
      }
    }
    // A public screen's visitors see it on its own, without the app's bar: its own ways back stay.
    if (top.has(key) || screen.public === true) continue;
    // Below the top level every screen says where it sits (the night of 2 Dec 2026: a lesson and its quiz had none):
    // the rail's destination and the Builder's model of the app follow it when the trail can't.
    if (placesKnown && !readOnly && !screen.copiedFrom && screen.parent === undefined) report(`${base}.parent`, NO_PARENT);
    const depth = depths.get(key) ?? Infinity;
    const above = [...(openers.get(key) || [])].filter((opener) => (depths.get(opener) ?? Infinity) < depth);
    const back = new Set([...above, ...(typeof screen.parent === "string" ? [screen.parent] : [])]);
    for (const { node, path } of buttonsIn(screen.content, `${base}.content`)) {
      const steps = Array.isArray(node.do) ? node.do : [];
      const go = steps.length === 1 && isObject(steps[0]?.go) ? steps[0].go : null;
      const handed = go ? goSteps(screens[go.screen]?.content, "content").filter((step) => step.go.screen === key && isObject(step.go.params)).map((step) => step.go.params) : [];
      if (go && back.has(go.screen) && onlyBack(go, screen, handed)) report(`${path}.do`, `this button only goes back to "${go.screen}": ${BACK_BUTTON}`);
    }
  }
}

/** Whether a table's or list's rows are changed in place: buttons, a menu or a switch on each row, or a swipe. */
function changesRows(node) {
  if (node.type === "table") return (Array.isArray(node.rowActions) && node.rowActions.length > 0) || node.swipe !== undefined;
  if (node.type === "list") return node.swipe !== undefined || (isObject(node.trailing) && (node.trailing.button !== undefined || node.trailing.menu !== undefined || node.trailing.switch !== undefined));
  return false;
}

/**
 * The save check of one purpose a screen (D-167), over the screen as it runs (its line items expanded): outside its
 * dialogs, at most one form, and never a form beside a list whose rows are changed in place. A tab is a page of its own
 * beside the parts around the tabs, which show with every tab.
 */
export function checkOnePurpose(base, screen, { report }) {
  const pages = [];
  const walk = (nodes, path, page) => (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!isObject(node) || node.type === "dialog") return;
    const at = `${path}[${index}]`;
    if (node.type === "form") page.forms.push(at);
    if (changesRows(node)) page.changing.push(at);
    walk(node.content, `${at}.content`, page);
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => {
      const own = { forms: [], changing: [] };
      pages.push(own);
      walk(tab?.content, `${at}.tabs[${tabIndex}].content`, own);
    });
  });
  const around = { forms: [], changing: [] };
  walk(screen?.content, `${base}.content`, around);
  for (const page of [{ forms: [], changing: [] }, ...pages]) {
    const forms = [...around.forms, ...page.forms];
    const changing = [...around.changing, ...page.changing];
    const refused = forms.length > 1 ? forms[1] : forms.length === 1 && changing.length ? forms[0] : null;
    if (refused) return report(refused, ONE_PURPOSE);
  }
}

/**
 * The most actions a screen's top app bar holds: two icon buttons, the rest in its overflow menu (D-170). A screen's
 * supporting pane and its bar actions are parts of its own content that the frame draws beside it and in its bar, as
 * it draws a FAB over it (Material 3's canonical layouts and top app bar).
 */
export const MOST_BAR_ACTIONS = 6;

/** Whether steps put a record away (`markObsolete`, an `if`'s branches included): a destructive action. */
const putsAway = (steps) => someStep(steps, (step) => "markObsolete" in step);

/** The settings of a screen's supporting pane and of its bar actions, for the save check's catalog. */
export const PANE_CATALOG = Object.freeze({ supporting: ["label", "content", "narrow"], actions: ["content"] });
/**
 * Where a supporting pane goes on a compact or medium window (D-170 amended): "hidden" by default, since a pane that
 * repeats the screen's own list only adds length there, or "below" the screen's content when it holds what the screen
 * doesn't.
 */
export const SUPPORTING_NARROW = Object.freeze(["hidden", "below"]);

const PANE_PARTS = {
  supporting: 'is the screen\'s supporting pane, beside it on a wide window (under it on a narrower one only with "narrow": "below"): put it in the screen\'s own content, not inside another part.',
  actions: "is the screen's actions in its top app bar: put it in the screen's own content, not inside another part."
};

/**
 * The Remove buttons a records piece makes (library.js), which ask nothing first: the app's snackbar says "Removed." with
 * Undo, which brings the record back (D-232). Any other button that puts a record away in a bar asks first.
 */
export const UNDONE_REMOVES = new WeakSet();

/**
 * The bar buttons a record page piece makes from its own actions that offer Undo (`undo`, D-334, library.js): its steps,
 * run on the shown record after the button ran, from the snackbar. Only these buttons take an `undo`; a free button
 * doesn't.
 */
export const BAR_UNDOES = new WeakSet();

/**
 * The bar buttons a record page piece makes from its choice field's moves (D-334, library.js), each to its group: the
 * moves of one field, of which a record shows at most `most` at once, those its value allows. The bar counts the group
 * as that many.
 */
export const BAR_MOVES = new WeakMap();

/** How many actions a bar's buttons are at most at once: each group of moves (BAR_MOVES) as many as it shows at once. */
function barCount(buttons) {
  const groups = new Set(buttons.map((button) => BAR_MOVES.get(button)).filter(Boolean));
  return buttons.filter((button) => !BAR_MOVES.has(button)).length + [...groups].reduce((sum, group) => sum + group.most, 0);
}

/**
 * The save check of a screen's `actions` part's buttons: icon buttons named by their labels, a destructive one asking
 * first (or a piece's own Remove, or a record page's action with its own Undo, offering Undo). `placeOf` names a button
 * a records piece made at what the piece wrote for it.
 */
function checkBarButtons(path, buttons, { report, icons, placeOf }) {
  if (!Array.isArray(buttons) || !buttons.length) return report(`${path}.content`, 'is the bar\'s buttons, e.g. [{ "type": "button", "label": "Edit", "icon": "edit", "do": [{ "openDialog": "edit" }] }].');
  if (barCount(buttons) > MOST_BAR_ACTIONS) report(`${path}.content`, `a top app bar holds at most ${MOST_BAR_ACTIONS} actions: two show as icons, the rest in its overflow menu.`);
  buttons.forEach((button, index) => {
    const at = placeOf(button, `${path}.content[${index}]`);
    if (button?.type !== "button") return report(at, "the bar's actions are buttons only.");
    if (typeof button.label !== "string" || !/^[^=\s].{0,39}$/su.test(button.label)) report(`${at}.label`, 'is the action\'s name in plain words, 1 to 40 characters, such as "Edit": its icon\'s name and tooltip.');
    if (button.emphasis !== undefined) report(`${at}.emphasis`, "the bar's actions are icon buttons: leave emphasis out (the screen's one main action is its FAB).");
    if (putsAway(button.do)) {
      if (button.confirm === undefined && button.undo === undefined && !UNDONE_REMOVES.has(button)) report(`${at}.confirm`, 'puts a record away, so it asks first: give it "confirm", such as "Remove this item?". It shows in the bar\'s overflow menu, in red.');
    } else if (!icons.includes(button.icon)) {
      report(`${at}.icon`, `shows as an icon button in the bar, so it ${ICON_REFUSAL}`);
    }
  });
}

/**
 * The save check of a screen's supporting pane and bar actions (D-170): each in the screen's own content only, at most one
 * a screen, never on a public screen (shown without the app's bar and panes); the pane holds parts, the bar buttons.
 */
export function checkPanes(base, screen, { report, icons, placeOf = (_node, path) => path }) {
  const seen = { supporting: 0, actions: 0 };
  const walk = (nodes, path, top) => (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!isObject(node)) return;
    const at = `${path}[${index}]`;
    if (PANE_PARTS[node.type]) {
      if (!top) report(at, PANE_PARTS[node.type]);
      else if (screen.public === true) report(at, "a public screen is shown without the app's bar and panes: put these parts in its own content.");
      else if ((seen[node.type] += 1) > 1) report(at, node.type === "supporting" ? "a screen has one supporting pane: put all its secondary content in it." : "a screen has one set of bar actions: put them all in it.");
      if (node.type === "actions") checkBarButtons(at, node.content, { report, icons, placeOf });
      else if (!Array.isArray(node.content) || !node.content.length) report(`${at}.content`, "is the pane's parts, such as a heading and a list.");
      if (node.type === "supporting" && node.narrow !== undefined && !SUPPORTING_NARROW.includes(node.narrow)) {
        report(`${at}.narrow`, 'is where the pane goes on a compact or medium window: "below" the screen\'s content, or "hidden" (the default, for a pane that repeats what the screen shows).');
      }
    }
    walk(node.content, `${at}.content`, false);
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => walk(tab?.content, `${at}.tabs[${tabIndex}].content`, false));
    if (Array.isArray(node.buttons)) walk(node.buttons, `${at}.buttons`, false);
  });
  walk(screen?.content, `${base}.content`, true);
}

/**
 * A screen's bar actions as its top app bar shows them (D-170, as the frame's `barActions`): the first two buttons that
 * put nothing away and have an icon as icon buttons, then every other one in the bar's ⋮ menu, the destructive ones
 * last. Each is `{ button, index, place: "icon" | "menu" }`, `index` its place in the part's content. A button its
 * `showIf` hides (`shows(button, index)` false) isn't there, and takes no icon's place.
 * @param {unknown} buttons The `actions` part's content.
 * @param {(button: any, index: number) => boolean} [shows]
 */
export function barPlaces(buttons, shows = () => true) {
  const all = (Array.isArray(buttons) ? buttons : []).map((button, index) => ({ button, index })).filter(({ button, index }) => button?.type === "button" && shows(button, index));
  const safe = all.filter(({ button }) => !putsAway(button.do));
  const icons = safe.filter(({ button }) => typeof button.icon === "string").slice(0, 2);
  const menu = [...safe.filter((entry) => !icons.includes(entry)), ...all.filter(({ button }) => putsAway(button.do))];
  return [...icons.map((entry) => ({ ...entry, place: "icon" })), ...menu.map((entry) => ({ ...entry, place: "menu" }))];
}

/** Every part of a list of parts outside dialogs, with its place and whether it is a form's own button. */
function partsOutsideDialogs(nodes, path, found = [], inForm = false) {
  (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!isObject(node) || node.type === "dialog") return;
    const at = `${path}[${index}]`;
    found.push({ node, path: at, inForm });
    partsOutsideDialogs(node.content, `${at}.content`, found, inForm);
    partsOutsideDialogs(node.buttons, `${at}.buttons`, found, inForm || node.type === "form");
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => partsOutsideDialogs(tab?.content, `${at}.tabs[${tabIndex}].content`, found, inForm));
  });
  return found;
}

/** Every spacer in a list of parts, dialogs included, whose parent isn't a row; a form's buttons are a row of their own. */
function spacersOutsideRows(nodes, path, inRow = false, found = []) {
  (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!isObject(node)) return;
    const at = `${path}[${index}]`;
    if (node.type === "spacer" && !inRow) found.push(at);
    spacersOutsideRows(node.content, `${at}.content`, node.type === "row", found);
    spacersOutsideRows(node.buttons, `${at}.buttons`, true, found);
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => spacersOutsideRows(tab?.content, `${at}.tabs[${tabIndex}].content`, false, found));
  });
  return found;
}

/**
 * The save check of a screen's spacers (Material 3): a spacer pushes a row's parts apart; anywhere else (a screen, a
 * dialog, a tab, a grid, a pane), where the screen and its dialogs space their parts already, it only adds a gap. An
 * app's screens only: a view (checkView, read-only) isn't held to it.
 */
export function checkSpacers(base, screen, { report }) {
  for (const path of spacersOutsideRows(screen?.content, `${base}.content`)) {
    report(path, "a spacer pushes apart the parts of a row; anywhere else it only adds a gap (the screen spaces its parts already): leave it out, or put it in a row.");
  }
}

// The names of the buttons a dialog draws itself (AppDialog): Cancel (holding a form with buttons, or asking a question)
// or Done (otherwise); and Close and Back, which a dialog needs no more than these, as it closes on a tap outside or Escape too.
const DIALOG_OWN_BUTTONS = new Set(["cancel", "close", "done", "back"]);
const closesDialog = (step) => isObject(step) && Object.keys(step).join() === "closeDialog";
const LEAVE_OUT = "the dialog draws its own button that closes it, at its foot (Cancel when it holds a form with buttons or asks a question, Done otherwise), and closes on a tap outside or Escape: leave this button out.";
const RENAME = 'is a name of the dialog\'s own buttons (Cancel, Close, Done, Back), which only close it, and this button does more: rename it to what it does, such as "Mark it done".';

/**
 * The save check of a dialog's buttons (Material 3): the dialog draws its own Cancel (holding a form with buttons, or
 * asking a question) or Done (otherwise), so a button of the app's whose steps only close it is refused; one called
 * Cancel, Close, Done or Back that does more is refused for its name alone, as it would read as the dialog's own; and a
 * dialog's main action is its form's button, drawn at its foot, so a primary button elsewhere in it is refused.
 */
function checkDialogButtons(nodes, path, { report }) {
  (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!isObject(node)) return;
    const at = `${path}[${index}]`;
    if (node.type !== "dialog") {
      checkDialogButtons(node.content, `${at}.content`, { report });
      (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => checkDialogButtons(tab?.content, `${at}.tabs[${tabIndex}].content`, { report }));
      return;
    }
    for (const { node: button, path: place, inForm } of partsOutsideDialogs(node.content, `${at}.content`)) {
      if (button.type !== "button") continue;
      const named = DIALOG_OWN_BUTTONS.has(typeof button.label === "string" ? button.label.trim().toLowerCase() : "");
      const steps = Array.isArray(button.do) ? button.do : [];
      const onlyCloses = steps.every(closesDialog) && (named || steps.length > 0);
      if (onlyCloses) {
        report(place, LEAVE_OUT);
      } else if (named) {
        report(`${place}.label`, RENAME);
      } else if (button.emphasis === "primary" && !inForm) {
        report(`${place}.emphasis`, 'a dialog\'s main action is its form\'s button, at its foot: leave emphasis out here, or make it "secondary" or "subtle".');
      }
    }
  });
}

const notifies = (step) => isObject(step) && "notify" in step;
/**
 * Whether every removal (`markObsolete`) in steps says what it did, its notice offering Undo (D-232): a `notify` runs
 * whenever it does, in the same steps, or after the `if` holding it in the steps around that (`said`). One in the `if`'s
 * other branch, or before it, isn't run with it (the server runs the branch chosen).
 */
function removalsSaid(steps, said = false) {
  const list = Array.isArray(steps) ? steps : [];
  const here = said || list.some(notifies);
  return list.every((step, index) => {
    if (!isObject(step)) return true;
    if ("markObsolete" in step && !here) return false;
    const after = said || list.slice(index + 1).some(notifies);
    return !isObject(step.if) || (removalsSaid(step.if.then, after) && removalsSaid(step.if.else, after));
  });
}
const SAYS_SO = 'a "notify" step that runs whenever it does (in the same steps, or after the "if" holding it), such as { "notify": "Removed." }, whose snackbar offers Undo.';

/**
 * Every action in a list of parts that may put a record away, with its place and what it takes to be safe: a button
 * (a table's row actions too) and a list row's menu item ask first (`confirm`); a list row's trailing button offers its
 * own Undo (`undo`), and a card's button either (`either`, D-334); a swipe, whose own snackbar says what it did, offers only its own Undo
 * (`swipe`); and a tap that can't ask first (a table's row, a list's item, a board's, calendar's or timeline's card, a FAB,
 * chips, an input's Enter or save, a row's switch flipped or undone) never puts one away (`never`), each found as its
 * steps' place. The bar's actions have their own rule (checkBarButtons).
 */
function actionsIn(nodes, path, found = []) {
  const take = (action, at, takes) => {
    if (isObject(action)) found.push({ action, path: at, takes });
  };
  const tap = (steps, at) => take({ do: steps }, at, "never");
  (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!isObject(node) || node.type === "actions") return;
    const at = `${path}[${index}]`;
    if (node.type === "button") take(node, at, "confirm");
    if (node.type === "fab" || node.type === "chips") tap(node.do, `${at}.do`);
    for (const key of ["onRowClick", "onOpen", "onClick", "onEnter", "onSave"]) tap(node[key], `${at}.${key}`);
    take(node.swipe, `${at}.swipe`, "swipe");
    const trailing = isObject(node.trailing) ? node.trailing : {};
    take(trailing.button, `${at}.trailing.button`, "undo");
    (Array.isArray(trailing.menu) ? trailing.menu : []).forEach((item, place) => take(item, `${at}.trailing.menu[${place}]`, "confirm"));
    if (isObject(trailing.switch)) for (const key of ["do", "undo"]) tap(trailing.switch[key], `${at}.trailing.switch.${key}`);
    (Array.isArray(node.rowActions) ? node.rowActions : []).forEach((button, place) => take(button, `${at}.rowActions[${place}]`, "confirm"));
    if (node.type === "cards") (Array.isArray(node.actions) ? node.actions : []).forEach((button, place) => take(button, `${at}.actions[${place}]`, "either"));
    // A list's selection actions (D-334) ask first or offer Undo, as a menu item does.
    if (isObject(node.select) && Array.isArray(node.select.actions)) node.select.actions.forEach((action, place) => take(action, `${at}.select.actions[${place}]`, "confirm"));
    actionsIn(node.content, `${at}.content`, found);
    actionsIn(node.buttons, `${at}.buttons`, found);
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => actionsIn(tab?.content, `${at}.tabs[${tabIndex}].content`, found));
  });
  return found;
}

/**
 * The save check of putting a record away (Material 3, D-232): wherever it is, an action whose steps put a record away
 * is one that can ask (never a tap: `never`), and it asks first (`confirm`, where it takes one: words or a formula,
 * anything else refused where it is given) or offers Undo (its own `undo`, or a `notify` step run with every removal,
 * whose snackbar offers Undo for it: removalsSaid; a swipe says what it did in its own snackbar, so only its `undo`
 * counts), so a slip is never final.
 */
function checkPutsAway(nodes, path, { report }) {
  for (const { action, path: at, takes } of actionsIn(nodes, path)) {
    if (!putsAway(action.do)) continue;
    if (takes === "never") {
      report(at, 'puts a record away at a tap, which can\'t ask first: use a button or ⋮ menu item with "confirm" for it, such as { "type": "button", "label": "Remove", "confirm": "Remove this item?", "do": [its steps] }.');
      continue;
    }
    const asked = (takes === "confirm" || takes === "either") && action.confirm !== undefined;
    if (asked || action.undo !== undefined || (takes !== "swipe" && removalsSaid(action.do))) continue;
    if (takes === "swipe") {
      report(`${at}.undo`, 'puts a record away, so it offers Undo: give it "undo" steps that bring the record back, or make it a row\'s button or menu item that asks first ("confirm").');
    } else if (takes === "confirm") {
      report(`${at}.confirm`, `puts a record away, so it asks first or offers Undo: give it "confirm", such as "Remove this item?", or ${SAYS_SO}`);
    } else if (takes === "either") {
      report(`${at}.undo`, `puts a record away, so it asks first or offers Undo: give it "confirm", such as "Remove this item?", "undo" steps that bring it back, or ${SAYS_SO}`);
    } else {
      report(`${at}.undo`, `puts a record away, so it offers Undo: give it "undo" steps that bring it back, or ${SAYS_SO}`);
    }
  }
}

/**
 * The save check of what each part is for (Material 3, D-170 amended), over the screen as it runs: a table compares
 * columns, so one column of things to open is a list; a screen's FAB is its one main action, so no other button
 * outside a form is primary beside it; the search bar is for finding things, so a quick add (an input adding on
 * Enter) never wears the search icon; a dialog draws its own Cancel or Done and its form's main action
 * (checkDialogButtons); and putting a record away asks first or offers Undo (checkPutsAway). A public screen keeps its
 * one-column tables: it can't have a list yet.
 */
export function checkMaterialParts(base, screen, { report }) {
  checkDialogButtons(screen?.content, `${base}.content`, { report });
  // A public screen never puts a record away (checkPublicScreen refuses the step itself).
  if (screen?.public !== true) checkPutsAway(screen?.content, `${base}.content`, { report });
  const parts = partsOutsideDialogs(screen?.content, `${base}.content`);
  const hasFab = parts.some(({ node }) => node.type === "fab");
  for (const { node, path, inForm } of parts) {
    const columns = Array.isArray(node.columns) ? node.columns : [];
    if (node.type === "table" && screen.public !== true && columns.length === 1 && !node.search && goesToAScreen(node.onRowClick)) {
      const list = `{ "type": "list", "rows": ${JSON.stringify(String(node.rows ?? "=data.<list>"))}, "title": ${JSON.stringify(String(columns[0]?.value ?? "=row.name"))}, "onOpen": [its onRowClick steps] }`;
      report(path, `a table compares columns side by side (figures, dates, money); one column of things to open is a list (Material 3): ${list}.`);
    }
    if (hasFab && node.type === "button" && node.emphasis === "primary" && !inForm) {
      report(`${path}.emphasis`, 'the screen\'s FAB is its one main action (Material 3): leave emphasis out here, or make it "secondary" or "subtle".');
    }
    if (node.type === "input" && node.onEnter !== undefined && node.icon === "search") {
      report(`${path}.icon`, 'an input that adds on Enter is a text field with the "add" icon; the search bar (icon "search") is only for finding things.');
    }
  }
}

// What a table compares (D-173): figures, amounts and dates, by a column's field's type or what its formula gives.
// `FIGURE_TYPES` are those fields' types, whose columns a table also shows as figures (AppNode.vue).
export const FIGURE_TYPES = new Set(["number", "money", "date", "datetime", "rating", "duration", "time"]);
const COMPARABLE_CALL = /\b(?:formatMoney|formatDate|daysSince|daysBetween|yearsSince|addDays|addMonths|startOfWeek|startOfMonth)\s*\(/u;

/** Why a list or table needs its empty words (D-173): every empty state has an icon and words (Material 3). */
export const emptyNeeded = (type) =>
  `is what the ${type} says when it has nothing, under the platform's icon: give it "empty", a sentence saying what ` +
  'would be here and how to add it, such as "No shops yet: add the shops you go to."';

/** Whether a table's column is a figure, an amount or a date: its field's type, or what its formula gives (`typeOf`). */
function comparableColumn(column, table, typeOf) {
  if (!isObject(column) || column.display === "chip" || typeof column.value !== "string" || !isFormula(column.value)) return false;
  const name = /^=row\.([A-Za-z_]\w*)$/u.exec(column.value)?.[1];
  const field = name && table ? table.fields.find((entry) => !entry.obsolete && entry.key === name) : null;
  if (field) return FIGURE_TYPES.has(field.type);
  if (COMPARABLE_CALL.test(column.value)) return true;
  return ["int", "double"].includes(typeOf(column.value));
}

/** Whether a table's rows are tapped, have buttons or are swiped: rows people act on. */
const actedOn = (node) =>
  (Array.isArray(node.onRowClick) && node.onRowClick.length > 0) ||
  (Array.isArray(node.rowActions) && node.rowActions.length > 0) ||
  node.swipe !== undefined;

/**
 * A table the Builder writes (D-173): it says something when empty, and what it is refused for when people act on it,
 * with the list it should be. A table compares figures (amounts, dates, counts) side by side, so it has three columns at
 * least, a figure among them (as its fields' types and formulas say, `typeOf` giving a formula's), and two when its rows
 * have their own buttons or a swipe (things to tick off); things to tick or open are a list. A public screen keeps its
 * tables (it can't have a list yet), and so does a table with its search box, which pages, sorts by a column and
 * searches its records, as a data table does; the one-column table whose rows open a screen has its own refusal
 * (checkMaterialParts).
 */
export function checkOwnTable(path, node, screen, { report, table, typeOf }) {
  if (node.empty === undefined) report(`${path}.empty`, emptyNeeded("table"));
  const columns = Array.isArray(node.columns) ? node.columns : [];
  const comparable = columns.filter((column) => comparableColumn(column, table, typeOf)).length;
  if (screen?.public === true || node.search || !actedOn(node)) return;
  if (columns.length === 1 && goesToAScreen(node.onRowClick)) return;
  // Rows with their own buttons or a swipe are things to tick off, so it takes two figures to be a table of them.
  const ticked = (Array.isArray(node.rowActions) && node.rowActions.length > 0) || node.swipe !== undefined;
  if (columns.length >= 3 && comparable >= (ticked ? 2 : 1)) return;
  const said = (value, fallback) => JSON.stringify(typeof value === "string" ? value : fallback);
  const button = Array.isArray(node.rowActions) ? node.rowActions.find(isObject) : null;
  const parts = [
    `"type": "list"`,
    `"rows": ${said(node.rows, "=data.<list>")}`,
    `"title": ${said(columns[0]?.value, "=row.name")}`,
    ...(columns[1] ? [`"supporting": ${said(columns[1].value, "=row.<field>")}`] : []),
    ...(Array.isArray(node.onRowClick) && node.onRowClick.length ? ['"onOpen": [its onRowClick steps]'] : []),
    ...(button ? [`"trailing": { "button": { "label": ${said(button.label, "Done")}, "icon": ${said(button.icon, "done")}, "do": [its steps] } }`] : []),
    ...(node.swipe !== undefined ? ['"swipe": its swipe'] : []),
    `"empty": ${said(node.empty, "Nothing here yet: add the first one.")}`
  ];
  report(
    path,
    "a table compares figures side by side (amounts, dates, counts): three columns at least, a figure among them, and two " +
      "when its rows have buttons or a swipe. Things to tick or open are a list (Material 3): the item's \"title\" and its " +
      "\"supporting\" line, a \"leading\" checkbox to tick it, \"onOpen\" to open it, a row's button as its \"trailing\" " +
      `button: { ${parts.join(", ")} }.`
  );
}

/** The suggestion for an action whose icon is taken: one that means an action only. */
const OWN_ACTION_ICON = "done";

/**
 * The icons a screen's actions wear, with their places: buttons (in a form, a dialog, the bar or the screen), its FAB, a
 * list's trailing button and menu, a table's row actions, and swipes. A list's leading icon and an input's are not
 * actions: they say what a thing is.
 */
function actionIcons(nodes, path, found = []) {
  const take = (action, at) => {
    if (isObject(action) && typeof action.icon === "string") found.push({ icon: action.icon, path: at, goes: goSteps(action.do, "do").map((step) => step.go.screen) });
  };
  (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!isObject(node)) return;
    const at = `${path}[${index}]`;
    if (node.type === "button" || node.type === "fab") take(node, `${at}.icon`);
    take(node.swipe, `${at}.swipe.icon`);
    const trailing = isObject(node.trailing) ? node.trailing : {};
    take(trailing.button, `${at}.trailing.button.icon`);
    (Array.isArray(trailing.menu) ? trailing.menu : []).forEach((item, place) => take(item, `${at}.trailing.menu[${place}].icon`));
    (Array.isArray(node.rowActions) ? node.rowActions : []).forEach((button, place) => take(button, `${at}.rowActions[${place}].icon`));
    actionIcons(node.content, `${at}.content`, found);
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => actionIcons(tab?.content, `${at}.tabs[${tabIndex}].content`, found));
    if (Array.isArray(node.buttons)) actionIcons(node.buttons, `${at}.buttons`, found);
  });
  return found;
}

/**
 * The save check of an action's icon (Material 3, D-171 amended): it never reuses an icon a navigation item wears, which
 * means going to that destination everywhere in the app (the navigation shows beside every screen, a rail or a bar). A
 * tick that is also List's reads as "go to List". A button that does go to that destination's screen, or one on that
 * screen itself (a Send on the Report screen), keeps its icon: there it means the same.
 */
export function checkActionIcons(definition, { report }) {
  const destinations = new Map();
  for (const item of Array.isArray(definition?.navigation?.items) ? definition.navigation.items : []) {
    if (isObject(item) && typeof item.icon === "string" && !destinations.has(item.icon)) destinations.set(item.icon, { label: String(item.label ?? item.screen), screen: item.screen });
  }
  if (!destinations.size) return;
  for (const [key, screen] of Object.entries(isObject(definition.screens) ? definition.screens : {})) {
    if (!isObject(screen) || screen.copiedFrom) continue;
    for (const { icon, path, goes } of actionIcons(screen.content, `screens.${key}.content`)) {
      const destination = destinations.get(icon);
      if (!destination || destination.screen === key || goes.includes(destination.screen)) continue;
      report(path, `"${icon}" is the navigation's icon for ${destination.label}, so here it would read as going there: give this action an icon of its own, such as "${icon === OWN_ACTION_ICON ? "add" : OWN_ACTION_ICON}".`);
    }
  }
}
