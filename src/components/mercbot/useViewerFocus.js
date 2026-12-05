import { onBeforeUnmount, onMounted } from "vue";

// What Tab reaches inside a viewer.
const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/**
 * A full-screen viewer (role="dialog") keeps the keyboard with it: as it opens, focus moves to the first thing in it
 * that takes focus; Tab and Shift+Tab go round what's in it, never to the page under it; as it closes, focus goes back
 * where it was.
 * @param {import("vue").Ref<{ $el: HTMLElement } | null>} root the viewer's root component (its v-theme-provider)
 */
export function useViewerFocus(root) {
  let before = null;
  const focusables = () => [...root.value.$el.querySelectorAll(FOCUSABLE)];

  function onKey(event) {
    if (event.key !== "Tab") return;
    const inside = focusables();
    if (!inside.length) return;
    const [first, last] = [inside[0], inside[inside.length - 1]];
    const at = document.activeElement;
    const within = inside.includes(at);
    if (event.shiftKey ? !within || at === first : !within || at === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  onMounted(() => {
    before = document.activeElement;
    focusables()[0]?.focus();
    window.addEventListener("keydown", onKey, true);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("keydown", onKey, { capture: true });
    if (before?.isConnected) before.focus();
  });
}
