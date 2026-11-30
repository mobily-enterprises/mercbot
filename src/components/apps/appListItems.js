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

/** The list parts among `nodes`, inside rows, grids and other parts too, never inside a dialog or a supporting pane. */
function listsAmong(nodes) {
  return (Array.isArray(nodes) ? nodes : []).flatMap((part) => {
    if (!part || typeof part !== "object" || part.type === "dialog" || part.type === "supporting") return [];
    return part.type === "list" ? [part] : listsAmong(part.content);
  });
}

/**
 * Whether a list without a leading control keeps the leading slot (24 px), so its words line up with another list's
 * that has one: only another in the same section of the same pane (D-170 amended). A screen's supporting part is a pane
 * of its own, and a section title (a text part of size "title", alone or in a row) starts a section, whose words start on the keyline
 * under it; two lists in one section read as one column, so theirs line up.
 * @param {any} node The list.
 * @param {string} path Its place in the screen ("content/2/content/1": the third part's second).
 * @param {any[]} content The screen's content.
 */
export function keepsLeadingSlot(node, path, content) {
  if (node?.leading || !Array.isArray(content)) return false;
  const [top, inner] = [...String(path).matchAll(/content\/(\d+)/gu)].map((found) => Number(found[1]));
  const supporting = content[top]?.type === "supporting";
  const pane = supporting ? content[top].content || [] : content;
  const at = supporting ? inner : top;
  // A section title, alone or in a row or grid beside its section's own buttons.
  const titled = (part) => (part?.type === "text" && part.size === "title") || (["row", "grid"].includes(part?.type) && (part.content || []).some(titled));
  let start = at;
  while (start > 0 && !titled(pane[start - 1])) start -= 1;
  let end = at + 1;
  while (end < pane.length && !titled(pane[end])) end += 1;
  return listsAmong(pane.slice(start, end)).some((other) => other !== node && other.leading);
}

/**
 * Whether a list reaches into its pane's margin (`margin-inline: -16px`), so its items' words start on the keyline the
 * pane's headings, chips and fields start on: a part of the screen's own content, or of its supporting pane's.
 * @param {string} path
 * @param {any[]} content The screen's content.
 */
export function bleedsToKeyline(path, content) {
  if (/^content\/\d+$/u.test(String(path))) return true;
  const inner = /^content\/(\d+)\/content\/\d+$/u.exec(String(path));
  return Boolean(inner && Array.isArray(content) && content[Number(inner[1])]?.type === "supporting");
}
