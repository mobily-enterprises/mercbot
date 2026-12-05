import { onBeforeUnmount, onMounted, reactive, watch } from "vue";
import { typedWithAltGr } from "./shortcuts.js";

/**
 * Keys typed for a dialog that loads with its first opening (the search palette) while it is still on its way: kept for
 * it, rather than lost or sent to whatever had the focus (a chat's message box, where Enter sends). From each opening
 * until the focus is inside the dialog (`inside`, given the key's event), a character typed is added to `typed.text`,
 * Backspace takes the last one off and Enter is noted (`typed.enter`), for the dialog to take as it shows. Each opening
 * starts from nothing; keys with Ctrl, Alt or Meta, and every other key (Escape, Ctrl+K), go on as before. It listens
 * before anything else on the page (capture), so nothing else sees a key it keeps.
 * @param {object} options
 * @param {import("vue").Ref<boolean>} options.open the dialog's opening
 * @param {(event: KeyboardEvent) => boolean} options.inside whether the key was pressed inside the dialog
 * @param {EventTarget} [options.target] where keys are heard: the window
 * @returns {{ text: string, enter: boolean }}
 */
export function useTypeAhead({ open, inside, target = window }) {
  const typed = reactive({ text: "", enter: false });
  watch(open, (value) => {
    if (value) Object.assign(typed, { text: "", enter: false });
  }, { flush: "sync" });

  function onKeydown(event) {
    if (!open.value || inside(event)) return;
    if ((event.ctrlKey || event.altKey || event.metaKey) && !typedWithAltGr(event)) return;
    const character = [...event.key].length === 1;
    if (!character && event.key !== "Backspace" && event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    // Once Enter is noted the dialog runs its choice as it shows: what is typed after it is for nothing.
    if (typed.enter) return;
    if (character) typed.text += event.key;
    else if (event.key === "Backspace") typed.text = [...typed.text].slice(0, -1).join("");
    else typed.enter = true;
  }

  onMounted(() => target.addEventListener("keydown", onKeydown, true));
  // Removed with { capture: true }, not a bare true: Node's EventTarget (26.5) leaves a listener that a bare true added
  // when a bare true removes it, so the tests' stand-in window kept hearing keys after the shell had gone. Browsers
  // take either.
  onBeforeUnmount(() => target.removeEventListener("keydown", onKeydown, { capture: true }));
  return typed;
}
