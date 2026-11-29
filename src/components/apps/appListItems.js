// A Material 3 list's items (D-167): the pure pieces AppList draws them with. An item has one meaning for a tap: it
// opens (`onOpen`), or, in a checklist without one, it ticks; its leading checkbox and its trailing button or menu run
// their own steps and never open it.

/** How many lines an item has, by what the list gives: a title, then an overline and supporting text. */
export function lineCount(node) {
  const count = 1 + (node.overline !== undefined ? 1 : 0) + (node.supporting !== undefined ? 1 : 0);
  return ["one", "two", "three"][count - 1];
}

/** Whether a list's open goes to another screen, so its items end in a chevron. */
export function opensScreen(node) {
  const goes = (steps) => (Array.isArray(steps) ? steps : []).some((step) => step?.go || (step?.if && (goes(step.if.then) || goes(step.if.else))));
  return goes(node.onOpen);
}

/**
 * What a tap on the item itself does: "open" with onOpen, "tick" in a checklist without one (the whole item is its
 * checkbox's), else nothing.
 */
export function itemTap(node) {
  if (Array.isArray(node.onOpen) && node.onOpen.length) return "open";
  return node.leading?.checkbox ? "tick" : null;
}

/**
 * The steps a tick runs, as the runtime names them: "do" ticks an unticked box, "undo" unticks a ticked one, and a ticked
 * box without undo steps stays ticked (null).
 * @param {any} node
 * @param {boolean} checked
 */
export function tickPlace(node, checked) {
  if (!checked) return "leading/checkbox/do";
  return node.leading?.checkbox?.undo ? "leading/checkbox/undo" : null;
}

/** The letter an avatar without a picture shows: the first of its words, in capitals. */
export function initialOf(value) {
  const text = String(value ?? "").trim();
  return text ? Array.from(text)[0].toUpperCase() : "";
}
