import { computed, ref, shallowRef } from "vue";

// Where amazing mode's cards go (D-322; the owner, 21 Dec 2026: "ANY form is a card that comes up in the chat"): the
// shell provides the open chat's place for cards, at the end of its conversation, while amazing mode shows it, and the
// shared dialog frame (MercbotDialogFrame.vue) shows there as a card instead of a dialog. Anywhere else there's none, and
// every frame is a dialog.
//
// Cards always come up on top of whatever is open: a surface that covers the chat (an open page, MercbotPageView.vue; the
// computer's full live view, MercbotLiveView.vue) has a tray of its own and puts it on the places while it's open, so a
// form opened from it, or while it's open, is a card in that tray rather than in the chat hidden under it. The place is
// the tray put on last that's still open, else the chat's own.

/**
 * The chat's place for cards: its element (a selector in a test that renders on the server), or null when there's none;
 * `on`, whether forms are cards here at all (amazing mode); and `push`, which puts a surface's tray on top of the places
 * and gives back what takes it off again; `cardsShown`, how many frames show as cards, each held by `showCard` until
 * what it gives back is called; `coveredTo`, where what's drawn over the place shown ends on the page (the shell's
 * header over the chat's own place; nothing over a tray), or null.
 * @typedef {{
 *   element: import("vue").Ref<Element | string | null>,
 *   on?: import("vue").Ref<boolean>,
 *   push?: (element: Element | string) => () => void,
 *   cardsShown?: import("vue").Ref<number>,
 *   showCard?: () => () => void,
 *   coveredTo?: () => number | null
 * }} ChatCardHost
 */

/** The key the shell provides the chat's place for cards under. */
export const CHAT_CARD_HOST_KEY = Symbol("mercbot.chat-card-host");

/** No place for cards: every frame is a dialog. @type {ChatCardHost} */
export const NO_CHAT_CARD_HOST = { element: shallowRef(null) };

/**
 * The places for cards the shell provides: the chat's own (`base`, its element or null), under the trays surfaces put on
 * it while they're open; all of them only while `on()` (amazing mode), else none, and every frame is a dialog.
 * @param {import("vue").Ref<Element | string | null>} base
 * @param {() => boolean} on
 * @returns {Required<ChatCardHost>}
 */
export function createCardPlaces(base, on) {
  const trays = shallowRef([]);
  const shown = computed(() => Boolean(on()));
  // How many frames show as cards now (MercbotDialogFrame.vue holds one each while it does): Mercbot's chat gives them
  // the room under him, his band rather than his big self (MercbotAmazingHeader.vue).
  const cardsShown = ref(0);
  return {
    on: shown,
    cardsShown: computed(() => cardsShown.value),
    showCard() {
      cardsShown.value += 1;
      let held = true;
      return () => {
        if (held) cardsShown.value -= 1;
        held = false;
      };
    },
    element: computed(() => (shown.value ? (trays.value.at(-1)?.element ?? base.value) : null)),
    push(element) {
      const tray = { element };
      trays.value = [...trays.value, tray];
      return () => {
        trays.value = trays.value.filter((other) => other !== tray);
      };
    }
  };
}

/**
 * A surface's tray as a function ref (`:ref`): put on `host`'s places as it's drawn, taken off as it goes.
 * @param {ChatCardHost} host
 * @returns {(element: Element | null) => void}
 */
export function cardTray(host) {
  let placed = null;
  let takeOff = null;
  // Vue calls it again as the surface redraws, with the same element: the tray keeps its place among the others.
  return (element) => {
    if (element === placed) return;
    takeOff?.();
    placed = element;
    takeOff = element && host.push ? host.push(element) : null;
  };
}

/** How long a card just opened is kept in view as it and the chat around it settle, in ms. */
const SETTLES_MS = 1000;

/** The box `element` scrolls in: the nearest one up that scrolls, or null. @param {Element} element */
function scrollerOf(element) {
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (/auto|scroll/u.test(getComputedStyle(box).overflowY)) return box;
  }
  return null;
}

/** Whether `element` is a field someone writes in (the composer, a form's field). @param {Element | null} element */
const writingIn = (element) => Boolean(element) && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/u.test(element.tagName));

/**
 * Scrolls `card` into view in `port`, its scroller, as the page shows it: whole, between the top it's seen from (the
 * scroller's own band, its scroll-padding-top, or the bottom edge of what's drawn over it, `coveredTo()`, whichever is
 * lower) and the dock at its foot (its scroll-padding-bottom: the composer and its notices); or from its top, just under
 * that, where it's taller than the room between them. Without a scroller, the page brings it into view.
 * @param {HTMLElement} card
 * @param {HTMLElement | null} port
 * @param {() => number | null} coveredTo
 * @param {ScrollBehavior} behavior
 */
function showWhole(card, port, coveredTo, behavior) {
  if (!port) {
    card.scrollIntoView({ block: "nearest", behavior });
    return;
  }
  const style = getComputedStyle(port);
  const seen = port.getBoundingClientRect();
  const top = Math.max(seen.top + (Number.parseFloat(style.scrollPaddingTop) || 0), coveredTo() ?? Number.NEGATIVE_INFINITY);
  const bottom = seen.bottom - (Number.parseFloat(style.scrollPaddingBottom) || 0);
  const box = card.getBoundingClientRect();
  const by = box.height > bottom - top || box.top < top ? box.top - top : Math.max(0, box.bottom - bottom);
  if (by) port.scrollBy({ top: by, behavior });
}

/**
 * A card just opened in the chat (amazing mode): the keyboard goes to its title (`.mb-ctemp__title`, which takes it
 * without a ring on touch), unless a field of its own already took it or the person is writing in a field outside it
 * (a card that opened by itself never takes the keyboard from the composer), and it's scrolled to show whole (showWhole), again
 * as it grows (its body loading) or its scroller changes size (Mercbot's chat giving it the room under him, his band in
 * place of his big self) while they settle, at once then, so the chat's own following of its end never outlasts it.
 * Answers what stops following them (it closing; else it stops after a moment). `coveredTo()` is where what's drawn
 * over its place ends on the page (amazing mode's header over the chat), or null.
 * @param {HTMLElement | null} card
 * @param {() => number | null} coveredTo
 * @returns {() => void}
 */
export function revealCard(card, coveredTo) {
  if (!card?.isConnected) return () => {};
  const focused = document.activeElement;
  if (!card.contains(focused) && !writingIn(focused)) card.querySelector(".mb-ctemp__title")?.focus({ preventScroll: true });
  const port = scrollerOf(card);
  showWhole(card, port, coveredTo, matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
  const size = () => `${card.offsetHeight}:${port ? port.clientHeight : 0}`;
  let seen = size();
  const settling = new ResizeObserver(() => {
    if (size() === seen) return;
    seen = size();
    showWhole(card, port, coveredTo, "auto");
  });
  settling.observe(card);
  if (port) settling.observe(port);
  let timer = 0;
  const letGo = () => {
    clearTimeout(timer);
    settling.disconnect();
  };
  timer = setTimeout(letGo, SETTLES_MS);
  return letGo;
}
