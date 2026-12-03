import { onScopeDispose, ref, watch } from "vue";
import { closestElement } from "@/browser.js";

/**
 * Point and ask (D-41) in an app's frame: while `pointing`, the part under the pointer is outlined (`highlight`, its box
 * in the window) and a click on it asks the Builder about it, its place, type and label, instead of pressing it; Escape
 * stops it.
 * @param {(part: { path: string, type: string, label: string }) => void} ask
 */
export function usePointAndAsk(ask) {
  const pointing = ref(false);
  const highlight = ref(null);
  const partAt = (event) => {
    const element = closestElement(event.target, "[data-app-path]");
    return element ? { element, path: element.dataset.appPath, type: element.dataset.appType, label: element.dataset.appLabel } : null;
  };
  function onPointMove(event) {
    if (!pointing.value) return;
    const box = partAt(event)?.element.firstElementChild?.getBoundingClientRect();
    highlight.value = box ? { top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` } : null;
  }
  function onPointClick(event) {
    if (!pointing.value) return;
    event.preventDefault();
    event.stopPropagation();
    const part = partAt(event);
    if (part) ask(part);
  }
  /** Starts pointing, or stops it (`on` false), the outline gone either way. */
  function point(on = !pointing.value) {
    pointing.value = on;
    highlight.value = null;
  }
  // Escape stops pointing, as the button does: the page hears keys only while pointing.
  function onPointKey(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    point(false);
  }
  const listening = (on) => (on ? window.addEventListener("keydown", onPointKey) : window.removeEventListener("keydown", onPointKey));
  watch(pointing, listening);
  onScopeDispose(() => pointing.value && listening(false));
  return { pointing, highlight, onPointMove, onPointClick, point };
}
