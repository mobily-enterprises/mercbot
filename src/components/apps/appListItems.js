// A Material 3 list's items (D-167): the pure pieces AppList draws them with. An item has one meaning for a tap: it
// opens (`onOpen`), or, in a checklist without one, it ticks; its leading checkbox and its trailing button, menu or switch
// run their own steps and never open it.

import { checkboxUndo, someStep } from "@local/apps/shared";

/**
 * How many lines an item has, by what the list gives: a title, then an overline and supporting text. `overline` and
 * `supporting` say whether the row's own overline and supporting text count: a row's that says nothing ("" for a to-do
 * without subtasks, a note left empty) isn't drawn, so its item is a line shorter.
 */
export function lineCount(node, overline = node.overline !== undefined, supporting = node.supporting !== undefined) {
  // A life indicator's words start the second line (D-171), with the supporting text or without.
  const count = 1 + (overline ? 1 : 0) + (supporting || node.life ? 1 : 0);
  return ["one", "two", "three"][count - 1];
}

/** Whether a list's open goes to another screen, so its items end in a chevron. */
export function opensScreen(node) {
  return someStep(node.onOpen, (step) => Boolean(step.go));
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
 * The steps a tick runs, as the runtime names them: "do" ticks an unticked box, "undo" unticks a ticked one (its own undo
 * steps, else setting back what its tick set, D-173), and a ticked box that can't be unticked stays ticked (null).
 * @param {any} node
 * @param {boolean} checked
 */
export function tickPlace(node, checked) {
  if (!checked) return "leading/checkbox/do";
  return checkboxUndo(node.leading?.checkbox) ? "leading/checkbox/undo" : null;
}

/**
 * The snackbar after a tick that can be taken back (D-173), as after a swipe: what happened, in the steps' own notify
 * ("Milk bought"), else "Ticked" and the item, with Undo unticking it on the same row; null for a tick that can't be.
 * @param {any} node
 * @param {{ effects?: object[] } | false | null | undefined} result what the tick's steps answered (false: they didn't run)
 * @param {string} title the item's title
 */
export function tickSnackbar(node, result, title) {
  if (!result || !checkboxUndo(node.leading?.checkbox)) return null;
  return { label: undoWords(result, "Ticked", title), place: "leading/checkbox/undo" };
}

/** The letter an avatar without a picture shows: the first letter or digit of its words (never an emoji), in capitals. */
export function initialOf(value) {
  return initialsOf(value, 1);
}

/** The first letter or digit of each of the first `count` words that have one, in capitals: "🪐 Solar System" is "SS". */
export function initialsOf(value, count = 2) {
  return String(value ?? "").split(/\s+/u).map((word) => /[\p{L}\p{N}]/u.exec(word)?.[0]).filter(Boolean).slice(0, count).join("").toUpperCase();
}

/**
 * The list parts among `nodes`, inside rows, grids and other parts too, never inside a dialog, a supporting pane or tabs
 * (each tab's parts are under its `tabs`, never its `content`).
 */
function listsAmong(nodes) {
  return (Array.isArray(nodes) ? nodes : []).flatMap((part) => {
    if (!part || typeof part !== "object" || part.type === "dialog" || part.type === "supporting") return [];
    return part.type === "list" ? [part] : listsAmong(part.content);
  });
}

/**
 * The leading slot a list without a leading control keeps, so its words line up with another list's that has one: its
 * width, 40 beside an avatar or a life ring, 24 beside an icon or a checkbox, else 0. Only another in the same section of
 * the same container counts (D-170 amended): a dialog is a container of its own, as a screen's supporting part is a pane
 * of its own and a tab a page of its own, and the screen outside them is one more; a section title (a text part of size "title", alone or in a row)
 * starts a section, whose words start on the keyline under it; two lists in one section read as one column, so theirs
 * line up.
 * @param {any} node The list.
 * @param {string} path Its place in the screen ("content/2/content/1": the third part's second).
 * @param {any[]} content The screen's content.
 * @returns {0 | 24 | 40}
 */
export function keepsLeadingSlot(node, path, content) {
  if (node?.leading || node?.life || !Array.isArray(content)) return 0;
  // Its container's parts, and the place among them of the part that holds it: the deepest dialog, supporting pane or
  // tab on its path, else the screen's content.
  let pane = content;
  let at = null;
  let holder = { content };
  let within = "";
  for (const [, key, index] of String(path).matchAll(/(\w+)\/(\d+)/gu)) {
    const parts = holder?.[key];
    if (!Array.isArray(parts)) break;
    if (at === null || (key === "content" && (["dialog", "supporting"].includes(holder.type) || within === "tabs"))) [pane, at] = [parts, Number(index)];
    [holder, within] = [parts[Number(index)], key];
  }
  if (at === null) return 0;
  // A section title, alone or in a row or grid beside its section's own buttons.
  const titled = (part) => (part?.type === "text" && part.size === "title") || (["row", "grid"].includes(part?.type) && (part.content || []).some(titled));
  let start = at;
  while (start > 0 && !titled(pane[start - 1])) start -= 1;
  let end = at + 1;
  while (end < pane.length && !titled(pane[end])) end += 1;
  const others = listsAmong(pane.slice(start, end)).filter((other) => other !== node && (other.leading || other.life));
  if (others.some((other) => other.life || other.leading?.avatar)) return 40;
  return others.length ? 24 : 0;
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

/**
 * A list's groups as one keyed run of headings and rows, for one TransitionGroup: a row is keyed by its record's id
 * wherever it sits, so a row that changes group moves there (Vue's FLIP) and keeps its parts, its life ring's arc
 * running to its new length. A row without an id is keyed by its place.
 * @param {{ heading: string | null, rows: any[] }[]} groups
 */
export function listEntries(groups) {
  return groups.flatMap((group, at) => [
    ...(group.heading === null ? [] : [{ key: `heading:${group.heading}`, heading: group.heading }]),
    ...group.rows.map((record, index) => ({ key: record?.id === undefined || record?.id === null ? `place:${at}:${index}` : `row:${record.id}`, record }))
  ]);
}

/**
 * What a row's Undo snackbar says (after a swipe, or a trailing button that can be undone): what happened, the steps'
 * own notify when they give one ("Milk marked used up"), else the platform's words, the action and its item.
 * @param {{ effects?: any[] } | false} result What the steps answered.
 * @param {string} label The action's name.
 * @param {string} title The item's title.
 */
export function undoWords(result, label, title) {
  const said = (result?.effects || []).find((effect) => typeof effect?.notify === "string" && effect.notify.trim());
  if (said) return said.notify;
  return title ? `${label}: ${title}` : label;
}

/**
 * Which rows of a list moved, and by how much (its FLIP, D-171 amended): `[key, dy]` for each row in both maps (its
 * key to its top, before and after the screen's data changed) whose top changed, so it can slide from where it was. A
 * row that came or went has nowhere to slide from.
 * @param {Map<string, number>} before
 * @param {Map<string, number>} after
 */
export function rowMoves(before, after) {
  const moves = [];
  for (const [key, top] of after) {
    const was = before.get(key);
    if (was !== undefined && Math.abs(was - top) >= 1) moves.push([key, was - top]);
  }
  return moves;
}
