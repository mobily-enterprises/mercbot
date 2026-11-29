import { isObject } from "./definitions.js";

// Screens that make sense (D-167, Material 3). The platform gives every screen below the top level its back arrow and
// its title, so an app never draws its own; and a screen has one purpose: it shows the record, and its edit and its
// adding happen in dialogs. Pure, for the save check (check.js) and the frame (AppFrame.vue).

/** Why a hand-made back button goes (D-167). */
export const BACK_BUTTON = "the platform's back arrow does this: remove the button.";
/** Why a screen holding a form beside another form, or beside a list people change, is refused (D-167). */
export const ONE_PURPOSE = "one purpose a screen (Material 3): show the record, and edit it or add to its lists in dialogs.";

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
export function openersOf(screens) {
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

/** Whether a `go` only goes back: to `target` with nothing but this screen's own params of the same names. */
function onlyBack(go, screen) {
  const params = isObject(go.params) ? go.params : {};
  return Object.entries(params).every(([name, value]) => value === `=params.${name}` && isObject(screen?.params) && Object.hasOwn(screen.params, name));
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

/**
 * The save check of screens' titles, parents and back buttons (D-167). `title` is words or a formula (checked with
 * the screen's own formulas); `parent` names another screen it sits under, which the app's model of its screens and
 * the save check read (the shell's Up follows where the screen was opened from, else the app's first screen), and
 * whose params this screen has. A button below the top level whose
 * one step goes to its parent, or to a screen nearer the top level that opens it, is what the back arrow does (an edit
 * screen's Save going back to its record opens the record too, yet the record's Edit is no way back).
 */
export function checkScreenPlaces(definition, { report }) {
  const screens = isObject(definition?.screens) ? definition.screens : {};
  const top = topLevelScreens(definition);
  const openers = openersOf(screens);
  const depths = depthsFrom(top, openers);
  for (const [key, screen] of Object.entries(screens)) {
    if (!isObject(screen)) continue;
    const base = `screens.${key}`;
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
    const depth = depths.get(key) ?? Infinity;
    const above = [...(openers.get(key) || [])].filter((opener) => (depths.get(opener) ?? Infinity) < depth);
    const back = new Set([...above, ...(typeof screen.parent === "string" ? [screen.parent] : [])]);
    for (const { node, path } of buttonsIn(screen.content, `${base}.content`)) {
      const steps = Array.isArray(node.do) ? node.do : [];
      const go = steps.length === 1 && isObject(steps[0]?.go) ? steps[0].go : null;
      if (go && back.has(go.screen) && onlyBack(go, screen)) report(`${path}.do`, `this button only goes back to "${go.screen}": ${BACK_BUTTON}`);
    }
  }
}

/** Whether a table's or list's rows are changed in place: buttons or a menu on each row, or a swipe. */
function changesRows(node) {
  if (node.type === "table") return (Array.isArray(node.rowActions) && node.rowActions.length > 0) || node.swipe !== undefined;
  if (node.type === "list") return node.swipe !== undefined || (isObject(node.trailing) && (node.trailing.button !== undefined || node.trailing.menu !== undefined));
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
