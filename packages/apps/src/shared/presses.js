import { DATA_REFERENCE } from "./definitions.js";
import { LINES_TABLES } from "./lines.js";
import { SHOWN_RECORDS, rowStepPlaces } from "./listParts.js";

// What a person can press on a screen (D-71's trying, D-175's saved tests): every button with where it sits (the
// runtime's path), whether it needs a row, and its label as written. Shared by the Builder's tryouts (trial.js), which
// press them, and by the save check of an app's tests (appTests.js), which refuses a press no button answers to.

/** What a list's or chips' place is called when the Builder presses it (D-167). */
export function placeLabel(node, place) {
  if (place === "onOpen") return "(open an item)";
  if (place === "leading/checkbox/do") return "(tick)";
  if (place === "leading/checkbox/undo") return "(untick)";
  if (place === "trailing/button/do") return node.trailing.button.label;
  if (place === "trailing/button/undo") return `${node.trailing.button.label} (Undo)`;
  if (place.startsWith("trailing/menu/")) return node.trailing.menu[Number(place.split("/")[2])]?.label;
  if (place === "swipe/do") return node.swipe.label;
  if (place === "swipe/undo") return `${node.swipe.label} (Undo)`;
  return "(chip)";
}

/**
 * Every button of a screen a person can press, with where it sits (the runtime's path), whether it needs a row, and its
 * label as written.
 * @param {object} screen
 * @returns {{ label: string, press: string, row?: boolean, form?: boolean, typed?: boolean }[]}
 */
export function buttonsOf(screen) {
  const found = [];
  const walk = (nodes, at, inRow = false) => {
    (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
      if (!node || typeof node !== "object") return;
      const path = `${at}/${index}`;
      if (node.type === "button" || node.type === "fab") found.push({ label: node.label, press: `${path}/do`, row: inRow });
      // A list's item and its controls, and a chip (D-167), each on a row.
      for (const [place] of rowStepPlaces(node)) found.push({ label: placeLabel(node, place), press: `${path}/${place}`, row: true });
      if (node.type === "form") (node.buttons || []).forEach((button, place) => found.push({ label: button?.label, press: `${path}/buttons/${place}/do`, form: true }));
      // A quick-add box's Enter (D-165): pressed with what's typed.
      if (node.type === "input" && node.onEnter) found.push({ label: `${node.label || "(quick add)"} (Enter)`, press: `${path}/onEnter`, typed: true });
      if (node.type === "table") {
        if (node.onRowClick) found.push({ label: "(row click)", press: `${path}/onRowClick`, row: true });
        // A row's swipe and its Undo (D-165).
        if (node.swipe?.do) found.push({ label: node.swipe.label, press: `${path}/swipe/do`, row: true });
        if (node.swipe?.undo) found.push({ label: `${node.swipe.label} (Undo)`, press: `${path}/swipe/undo`, row: true });
        walk(node.rowActions, `${path}/rowActions`, true);
      }
      if (node.type === "tabs") (node.tabs || []).forEach((tab, place) => walk(tab?.content, `${path}/tabs/${place}/content`, inRow));
      walk(node.content, `${path}/content`, inRow);
    });
  };
  walk(screen?.content, "content");
  return found;
}

// The parts whose rows a press runs on (D-167): a row's button belongs to the list it sits in.
const ROWS_PARTS = new Set(["list", "table", "chips", ...SHOWN_RECORDS]);
const words = (value) => String(value ?? "").trim().toLowerCase();
/** Plain words a part shows, never a formula's. */
const plainText = (node) => (node?.type === "text" && typeof node.value === "string" && !node.value.startsWith("=") ? node.value : null);

/**
 * The names a row's press at `press` on `screen` knows its list by (D-175, amended 2026-12-12): the query its rows come
 * from, as app_try shows the list ("wants"), and the heading a person reads just above it, a text part or a row
 * starting with one ("Got today"), or else the title of the tab it sits in ("Open"). A line items part's own
 * buttons (lines.js: Add line, its Add, an edited line's Save, a line's Edit and Remove) are on its list too. None for a
 * press on no list.
 * @param {object} screen
 * @param {string} press
 * @returns {string[]}
 */
export function listNames(screen, press) {
  let node = screen;
  let names = [];
  let tab = null; // the tab whose content `node` is, while it is
  let inTabs = false;
  for (const step of String(press || "").split("/").filter(Boolean)) {
    const next = Array.isArray(node) ? node[Number(step)] : node?.[step];
    const opening = inTabs && Array.isArray(node) ? next : null;
    inTabs = !Array.isArray(node) && step === "tabs";
    // A line items part, as it runs: a grid of its heading, its lines and their buttons and dialogs.
    const lines = Array.isArray(next?.content) ? next.content.findIndex((part) => LINES_TABLES.has(part)) : -1;
    if (lines >= 0) {
      names = [DATA_REFERENCE.exec(String(next.content[lines].rows || ""))?.[1], plainText(next.content[lines - 1])].filter(Boolean);
    } else if (Array.isArray(node) && ROWS_PARTS.has(next?.type)) {
      const before = node[Number(step) - 1];
      const heading = plainText(before) ?? (before?.type === "row" && Array.isArray(before.content) ? plainText(before.content[0]) : null)
        ?? (tab?.content === node && typeof tab.title === "string" ? tab.title : null);
      names = [DATA_REFERENCE.exec(String(next.rows || ""))?.[1], heading].filter(Boolean);
    }
    if (opening) tab = opening;
    node = next;
  }
  return names;
}

/** `buttons` (buttonsOf `screen`'s) on the list a step names by one of its listNames, any case: all of them without one. */
export const onList = (screen, buttons, list) => (list === undefined || list === null
  ? buttons
  : buttons.filter((button) => listNames(screen, button.press).some((name) => words(name) === words(list))));

/** Whether `press` (a button's path or its label, any case) names one of `buttons`. */
export const pressNames = (buttons, press) => {
  const wanted = words(press);
  return buttons.some((button) => button.press === press || words(button.label) === wanted);
};
