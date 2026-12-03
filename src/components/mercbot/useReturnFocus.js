import { watch } from "vue";

/**
 * A dialog the shell opens (a button's click, a shortcut, a link) gives the keyboard back where it was as it closes: to
 * what had focus when it opened, so a person who opened it from the sidebar's + is on that + again. Vuetify gives focus
 * back only to a dialog's own activator, and these open from a model. Focus goes back only if it was left in a dialog
 * or lost to the page (Escape, Close, Cancel, a choice made); a close that put it somewhere else, or a click on the page
 * outside, keeps it there, and an opener no longer in the page leaves it where the browser puts it.
 * @param {import("vue").WatchSource<boolean>} open whether the dialog is open
 */
export function useReturnFocus(open) {
  let opener = null;
  // Taken as `open` turns true, before the dialog moves focus into itself, or as a dialog that loads with its first
  // opening (MercbotShell.vue openedOnce) starts, already open.
  watch(open, (shown) => {
    if (shown) opener = typeof document === "undefined" ? null : document.activeElement;
  }, { flush: "sync", immediate: true });
  watch(open, (shown) => {
    if (shown) return;
    const back = opener;
    opener = null;
    if (!back?.isConnected) return;
    const at = document.activeElement;
    const lost = !at || at === document.body || Boolean(at.closest(".v-overlay__content, [role='dialog']"));
    if (lost && at !== back) back.focus({ preventScroll: true });
  }, { flush: "post" });
}
