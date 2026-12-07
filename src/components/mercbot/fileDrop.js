import { getCurrentScope, onScopeDispose, ref } from "vue";

// Files dragged in from the computer (D-114, 2026-12-07). A drag carries files when the browser lists "Files" among its
// types; text, a link or something dragged inside the page doesn't, and is left alone.

/** Whether a drag carries files from outside the page. */
export const carriesFiles = (event) => [...(event.dataTransfer?.types || [])].includes("Files");

/**
 * A drop zone for files: `over` while files are dragged over it, `refused` when it can't take them. The browser fires
 * an enter and a leave for each of the zone's elements the drag crosses, so the zone counts them and shows until the
 * drag has left them all (or leaves for an element outside it), never flickering over its children. It also goes when
 * the drag ends, files are dropped anywhere else in the page or Esc is pressed (listened for on `page` only while it
 * shows). A drop hands every file at once to `drop`.
 * @param {{
 *   zone: () => { contains: (node: unknown) => boolean } | null,
 *   takes: () => boolean | null,
 *   drop: (files: File[]) => unknown,
 *   page?: EventTarget
 * }} options `takes` answers whether the zone takes files now: false shows it refusing them, null means it isn't a
 *   drop zone (no chat open)
 */
export function useFileDrop({ zone, takes, drop, page = globalThis.window }) {
  const over = ref(false);
  const refused = ref(false);
  let depth = 0;

  const ours = (event) => carriesFiles(event) && takes() !== null;
  const endOnEsc = (event) => {
    if (event.key === "Escape") hide();
  };
  function show() {
    refused.value = !takes();
    if (over.value) return;
    over.value = true;
    for (const type of ["dragend", "drop"]) page?.addEventListener(type, hide);
    page?.addEventListener("keydown", endOnEsc);
  }
  function hide() {
    depth = 0;
    if (!over.value) return;
    over.value = false;
    for (const type of ["dragend", "drop"]) page?.removeEventListener(type, hide);
    page?.removeEventListener("keydown", endOnEsc);
  }
  if (getCurrentScope()) onScopeDispose(hide);

  function enter(event) {
    if (!ours(event)) return;
    event.preventDefault();
    depth += 1;
    show();
  }
  function dragOver(event) {
    if (!ours(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = takes() ? "copy" : "none";
    show();
  }
  function leave(event) {
    if (!ours(event)) return;
    depth = Math.max(0, depth - 1);
    // Leaving for an element outside the zone, or out of the window (no element), ends it whatever the count says.
    if (!depth || !zone()?.contains(event.relatedTarget)) hide();
  }
  function dropped(event) {
    if (!ours(event)) return;
    event.preventDefault();
    hide();
    if (takes()) drop([...(event.dataTransfer.files || [])]);
  }

  return { over, refused, enter, dragOver, leave, drop: dropped };
}

/**
 * Keeps the page when files are dropped outside every drop zone, where the browser would open the file in place of
 * Mercbot. Only file drags, and only those no drop zone took: a zone's own handler runs first, nearer the element, and
 * one that takes the drag says so (`defaultPrevented`), so it keeps its choice. Answers the function that stops it.
 * @param {EventTarget} page
 */
export function keepPageOnFileDrops(page) {
  const keep = (event) => {
    if (event.defaultPrevented || !carriesFiles(event)) return;
    event.preventDefault();
    if (event.type === "dragover") event.dataTransfer.dropEffect = "none";
  };
  page.addEventListener("dragover", keep);
  page.addEventListener("drop", keep);
  return () => {
    page.removeEventListener("dragover", keep);
    page.removeEventListener("drop", keep);
  };
}
