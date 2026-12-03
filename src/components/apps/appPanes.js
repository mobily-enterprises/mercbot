// An app's screens in Material 3's canonical layouts (D-170), the platform's for every app and chosen by the window:
// list-detail (a screen opened from a list shows beside that list) and the supporting pane (a screen's secondary
// content, `supporting`, beside it), and the screen's actions in the top app bar (`actions`). Pure, for AppFrame,
// AppScreenPane and AppBarActions.
import { belowTop } from "./appNavigation.js";

/** The part holding a screen's secondary content: a pane beside it on an expanded window, under it otherwise. */
export const SUPPORTING = "supporting";
/** The part holding a screen's actions, drawn in its top app bar: icon buttons, the rest in the bar's overflow menu. */
export const BAR_ACTIONS = "actions";

/**
 * Material 3's pane widths in px: the list pane of list-detail 320 on an expanded window (840 to 1199), narrower than
 * Material's 360 so the detail keeps the room (the owner, 1 Dec), and 400 on a large one, the supporting pane 360; a text-only screen reads at most 720 wide.
 */
export const PANES = Object.freeze({ list: 320, listLarge: 400, supporting: 360, reading: 720 });
/** Windows at least this wide (the app's area beside the open chat) are expanded, and at least `large` large. */
export const WIDTHS = Object.freeze({ expanded: 840, large: 1200 });
/**
 * How many of a screen's actions show as icon buttons in its top app bar, the rest in its overflow menu; in a compact
 * window one, so the bar keeps room for its title and the Ask pill on one line.
 */
export const BAR_ICONS = 2;
export const COMPACT_BAR_ICONS = 1;

/** The heights in px a snackbar keeps clear of: the phone's navigation bar and a FAB (its 16 px margin and 56 px). */
const NAVIGATION_BAR = 80;
const FAB_ROOM = 72;

/** What a list pane gives its lists (`AppList`): `selected(node, record)`, whether the item is the one shown beside it. */
export const APP_PANE_KEY = "appPane";
/** Outside a list pane no item is selected. */
export const NO_APP_PANE = Object.freeze({ selected: () => false });

/** The steps a list's item or a table's row runs when it opens. */
const openSteps = (node) => (node?.type === "list" ? node.onOpen : node?.type === "table" ? node.onRowClick : null);

/** The first `go` in a list of steps, an `if`'s branches included. */
function goIn(steps) {
  for (const step of Array.isArray(steps) ? steps : []) {
    if (step?.go && typeof step.go === "object") return step.go;
    const branch = step?.if && typeof step.if === "object" ? goIn([...(step.if.then || []), ...(step.if.else || [])]) : null;
    if (branch) return branch;
  }
  return null;
}

/** The list and table parts of a list of parts, rows, grids and tabs included, never inside a dialog. */
function listsIn(nodes, found = []) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== "object" || node.type === "dialog") continue;
    if (node.type === "list" || node.type === "table") found.push(node);
    listsIn(node.content, found);
    for (const tab of Array.isArray(node.tabs) ? node.tabs : []) listsIn(tab?.content, found);
  }
  return found;
}

/** Whether a screen lists what the screen `key` shows: a list whose item, or a table whose row, opens it. */
export function listsTo(screen, key) {
  return listsIn(screen?.content).some((node) => goIn(openSteps(node))?.screen === key);
}

/**
 * The list screen a screen shows beside on an expanded window (list-detail): below the top level, its `parent`, else
 * the screen the shell's Up goes back to (`from`, the last of JSKIT's trail), else the app's first screen, where Up goes
 * from a page opened afresh (D-168), the first of them that lists it and is a list screen, with no params of its own.
 * So an address shows a list beside it however it was reached: opened afresh (a link, a reload) or from another screen,
 * a page its first screen lists has that list beside it (UI pass). Another record's page (a course beside its unit)
 * isn't one: its params mean its own record, not this one's, so the page fills the window. Null on a compact or medium
 * window, where each screen is a page of its own.
 * @param {any} definition
 * @param {string} key The screen on show.
 * @param {{ expanded: boolean, from?: string | null }} options
 * @returns {string | null}
 */
export function listPaneOf(definition, key, { expanded, from = null }) {
  const screens = definition?.screens || {};
  const screen = screens[key];
  if (!expanded || !screen || !belowTop(definition, key)) return null;
  for (const candidate of [screen.parent, from, definition.home]) {
    const list = typeof candidate === "string" && candidate !== key ? screens[candidate] : null;
    if (list && !list.copiedFrom && !Object.keys(list.params || {}).length && listsTo(list, key)) return candidate;
  }
  return null;
}

/** The params the list pane's screen opens with: its own, by name, from the detail's. */
export function paneParams(definition, paneKey, params = {}) {
  const names = Object.keys(definition?.screens?.[paneKey]?.params || {});
  return Object.fromEntries(names.map((name) => [name, String(params[name] ?? "")]));
}

/**
 * Whether a list's record is the one shown beside it: its item opens the shown screen with the shown params.
 * @param {any} node The list or table part.
 * @param {any} record
 * @param {{ rowScope: Function, evaluate: Function }} runtime The list pane's screen runtime.
 * @param {{ screen: string, params: Record<string, string> } | null} shown The detail on show.
 */
export function opensShown(node, record, runtime, shown) {
  const go = goIn(openSteps(node));
  if (!shown || !go || go.screen !== shown.screen) return false;
  const scope = runtime.rowScope(node.rows, record);
  const params = go.params || {};
  const names = Object.keys(shown.params || {});
  return names.length > 0 && names.every((name) => name in params && String(runtime.evaluate(params[name], scope) ?? "") === String(shown.params[name] ?? ""));
}

/**
 * A screen's parts by where the frame draws them: its content, its supporting part and its bar actions, each with its
 * place in the stored screen. Only the screen's own content holds the two (the save check refuses them deeper).
 * @param {any} screen
 */
export function screenParts(screen) {
  const parts = { main: [], supporting: null, actions: null };
  (Array.isArray(screen?.content) ? screen.content : []).forEach((node, index) => {
    const part = { node, path: `content/${index}` };
    if (node?.type === SUPPORTING) parts.supporting ??= part;
    else if (node?.type === BAR_ACTIONS) parts.actions ??= part;
    else parts.main.push(part);
  });
  return parts;
}

/**
 * The list pane's parts (list-detail, D-170): its screen's content, then its supporting content under it when that goes
 * below on a narrow window (the pane is one); its bar actions are its own page's. Beside a detail with a FAB of its own
 * (`detailFab`) its FAB is left out: one FAB a window (docs/ui-style.md, section 6), never two side by side.
 * @param {any} screen The list screen.
 * @param {{ detailFab: boolean }} beside
 */
export function listPaneParts(screen, { detailFab }) {
  const parts = screenParts(screen);
  const below = parts.supporting?.node?.narrow === "below" ? partsIn(parts.supporting) : [];
  return [...parts.main.filter((part) => !(detailFab && part.node?.type === "fab")), ...below];
}

/** The parts inside a part (a supporting pane's), with their places. */
export const partsIn = (part) => (Array.isArray(part?.node?.content) ? part.node.content : []).map((node, index) => ({ node, path: `${part.path}/content/${index}` }));

/** Whether steps put a record away (`markObsolete`, an `if`'s branches included): a destructive action. */
export function destructive(steps) {
  return (Array.isArray(steps) ? steps : []).some((step) => Boolean(step?.markObsolete) || Boolean(step?.if && (destructive(step.if.then) || destructive(step.if.else))));
}

/**
 * A screen's bar actions as the top app bar shows them: the first `count` (two; one in a compact window) that aren't
 * destructive and have an icon as icon buttons, every other one in its overflow menu, the destructive ones last. A button
 * its `showIf` hides (`shows`, the screen's runtime's answer) isn't there, as anywhere else on a screen.
 * @param {{ node: any, path: string } | null} part The screen's `actions` part.
 * @param {number} [count]
 * @param {(node: any) => boolean} [shows]
 */
export function barActions(part, count = BAR_ICONS, shows = () => true) {
  const buttons = partsIn(part).filter(({ node }) => node?.type === "button" && shows(node));
  const safe = buttons.filter(({ node }) => !destructive(node.do));
  const icons = safe.filter(({ node }) => typeof node.icon === "string").slice(0, count);
  return {
    icons,
    overflow: [...safe.filter((button) => !icons.includes(button)), ...buttons.filter(({ node }) => destructive(node.do))]
  };
}

// The parts that only show words; a screen of nothing else reads at a comfortable measure, never a whole wide pane.
const WORDS = new Set(["text", "chip", "spacer", "field", "row", "grid"]);
/** Whether a screen's content is text only (words, chips and fields, in rows and grids). */
export function textOnly(parts) {
  const words = (nodes) => nodes.every((node) => WORDS.has(node?.type) && words(Array.isArray(node.content) ? node.content : []));
  return parts.length > 0 && words(parts.map((part) => part.node));
}

/**
 * How far above the window's foot an app's snackbar sits (its `--app-snackbar-bottom`), past Vuetify's own 8 px and the
 * home bar it already keeps clear of: above a phone's navigation bar and above a FAB, so it never covers either.
 * @param {{ bar: boolean, fab: boolean }} under
 */
export const snackbarBottom = ({ bar, fab }) => `${(bar ? NAVIGATION_BAR : 0) + (fab ? FAB_ROOM : 0)}px`;

/**
 * The platform's own entries in a phone's overflow menu (D-168), as AppMoreMenu's groups: the app's Settings page where
 * no rail has it, then Ask Builder, Point and ask and App details. Where the app is kept open is the bar's (D-202), never
 * the app's own menu.
 * @param {{ settings: object | null, settingsCurrent?: boolean, pointing?: boolean, ask?: Function, point?: Function, details?: Function }} options
 */
export function platformEntries({ settings, settingsCurrent = false, pointing = false, ask, point, details }) {
  return [
    settings ? [{ key: "settings", title: "Settings", icon: "$settings", to: settings, active: settingsCurrent, testid: "app-settings" }] : [],
    [
      { key: "ask", title: "Ask Builder", icon: "$smartToy", select: ask },
      { key: "point", title: "Point and ask", icon: "$adsClick", active: pointing, select: point },
      { key: "details", title: "App details", icon: "$info", select: details }
    ]
  ];
}
