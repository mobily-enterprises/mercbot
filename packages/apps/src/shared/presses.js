import { rowStepPlaces } from "./listParts.js";

// What a person can press on a screen (D-71's trying, D-175's saved tests): every button with where it sits (the
// runtime's path), whether it needs a row, and its label as written. Shared by the Builder's tryouts (trial.js), which
// press them, and by the save check of an app's tests (appTests.js), which refuses a press no button answers to.

/** What a list's or chips' place is called when the Builder presses it (D-167). */
export function placeLabel(node, place) {
  if (place === "onOpen") return "(open an item)";
  if (place === "leading/checkbox/do") return "(tick)";
  if (place === "leading/checkbox/undo") return "(untick)";
  if (place === "trailing/button/do") return node.trailing.button.label;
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

/** Whether `press` (a button's path or its label, any case) names one of `buttons`. */
export const pressNames = (buttons, press) => {
  const wanted = String(press).trim().toLowerCase();
  return buttons.some((button) => button.press === press || String(button.label ?? "").trim().toLowerCase() === wanted);
};
