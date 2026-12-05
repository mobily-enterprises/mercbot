import { onBeforeUnmount, onMounted } from "vue";

/**
 * Escape closes a full-screen viewer, before anything under it hears the key. An Escape that ends a word still being
 * composed (an IME's candidates, or a key the composer holds: keyCode 229) is the composer's, and closes nothing.
 * @param {() => void} close
 */
export function useEscapeToClose(close) {
  function onKey(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  onMounted(() => window.addEventListener("keydown", onKey, true));
  onBeforeUnmount(() => window.removeEventListener("keydown", onKey, { capture: true }));
}
