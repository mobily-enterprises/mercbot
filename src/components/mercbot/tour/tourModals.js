import { onScopeDispose, ref, watch } from "vue";
import { findAnchor } from "./tourAnchors.js";

// The dialogs the apps tour waits under (D-278, amended 2026-12-07): any modal dialog open on the page, Vuetify's
// (Settings, Add bots, a confirmation) and any of a copy built on Mercbot alike, as a standard `aria-modal="true"`
// dialog says it is, so nothing needs to know about the tour. The tour shows no card and takes no focus while one is
// open, so it never fights a dialog's focus trap. Not counted: the tour's own card (`data-tour-overlay`), a surface the
// tour works over (inside `data-tour-surface`), and a dialog holding the control the tour's card points at.

const MODAL = "[aria-modal=\"true\"]";
// What the page's changes are followed by while the tour runs: a dialog added or removed anywhere, or an element made
// modal or no longer so; and of each modal dialog on the page, its own class (Vuetify's overlay, kept in the page while
// it closes, loses `v-overlay--active`), style and hidden. Never any other element's class or style, which change all
// the time on an idle page (the bot faces' glances, D-44), so they cost nothing.
const PAGE_CHANGES = { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-modal"] };
const DIALOG_CHANGES = { attributes: true, attributeFilter: ["class", "style", "hidden"] };

/**
 * Whether a modal dialog other than the tour's own surfaces holds the page.
 * @param {{ querySelectorAll: (selector: string) => Iterable<Element> }} page
 * @param {Element | null} anchor the element the tour's card points at (an app's frame for a control inside it), or null
 */
export function blockingModal(page, anchor) {
  return [...page.querySelectorAll(MODAL)].some((dialog) =>
    dialog.getClientRects().length > 0 &&
    // Vuetify's overlay stays in the page while it closes, no longer active.
    (!dialog.classList.contains("v-overlay") || dialog.classList.contains("v-overlay--active")) &&
    !dialog.closest("[data-tour-overlay], [data-tour-surface]") &&
    !(anchor && dialog.contains(anchor)));
}

/**
 * Whether a modal dialog other than the tour's own holds the page now, followed only while `active` (the tour runs) as
 * the page changes (a MutationObserver, its changes taken together once per task) and as the tour's card points
 * elsewhere. While the tour doesn't run, nothing on the page is followed and the answer is false.
 * @param {() => (string | { frame: string, text: string })[]} anchors the current card's
 * @param {() => boolean} active
 */
export function useModalOpen(anchors, active) {
  const open = ref(false);
  let observer = null;
  let followed = null;
  let queued = false;

  /** The page's changes followed: the whole page's dialogs coming and going, and each modal dialog's own look. */
  function follow(dialogs) {
    if (followed && dialogs.length === followed.length && dialogs.every((dialog, at) => dialog === followed[at])) return;
    followed = dialogs;
    observer.disconnect();
    observer.observe(document.body, PAGE_CHANGES);
    for (const dialog of dialogs) observer.observe(dialog, DIALOG_CHANGES);
  }

  function check() {
    queued = false;
    if (!observer) return;
    const dialogs = [...document.querySelectorAll(MODAL)];
    follow(dialogs);
    const found = dialogs.length ? findAnchor(anchors()) : null;
    open.value = dialogs.length > 0 && blockingModal(document, found ? found.frame || found.element : null);
  }
  const soon = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(check);
  };

  function stop() {
    observer?.disconnect();
    observer = null;
    followed = null;
    open.value = false;
  }

  watch(() => JSON.stringify(anchors()), () => observer && soon());
  // Begun as the tour starts, before it reads whether a dialog holds the page, and ended with it.
  watch(() => Boolean(active()), (on) => {
    if (!on) {
      stop();
      return;
    }
    observer = new MutationObserver(soon);
    check();
  }, { immediate: true, flush: "sync" });
  onScopeDispose(stop);
  return open;
}
