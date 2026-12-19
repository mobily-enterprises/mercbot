// A Material 3 list's items (D-167): the pure pieces AppList draws them with. An item has one meaning for a tap: it
// opens (`onOpen`), or, in a checklist without one, it ticks; its leading checkbox and its trailing button or menu run
// their own steps and never open it.

import { checkboxUndo } from "@local/apps/shared";

/**
 * How many lines an item has, by what the list gives: a title, then an overline and supporting text. `overline` says
 * whether the overline counts: a row's that says nothing ("" for a to-do without subtasks) isn't drawn, so its item is a
 * line shorter.
 */
export function lineCount(node, overline = node.overline !== undefined) {
  // A life indicator's words start the second line (D-171), with the supporting text or without.
  const count = 1 + (overline ? 1 : 0) + (node.supporting !== undefined || node.life ? 1 : 0);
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
  if (node?.leading || node?.life || !Array.isArray(content)) return false;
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
  return listsAmong(pane.slice(start, end)).some((other) => other !== node && (other.leading || other.life));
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
