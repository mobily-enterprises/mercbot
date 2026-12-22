import { onBeforeUnmount, onMounted, watch } from "vue";
import { EASE, MOTION, morphFrom } from "./morph.js";
import { keptInPlace } from "./useChatScroll.js";

// Amazing mode's header changing size (MercbotAmazingHeader.vue: Mercbot's own chat between its band and its big size, a
// room's picture and its band), as one layout (plan item 14): the header takes its new height at once, so the chat under
// it lays out once, and what's drawn plays the change by transform alone, MOTION.place long, all together. In Mercbot's own
// chat each piece (his cloud, his name, his monitor, each door) is noted where it is just before (mid-move too, so a quick
// change back starts from there) and moved from there into its new place (morph.js morphFrom), scaling as it goes: the
// cloud shrinks or grows as it travels (the owner, 21 Dec 2026: "the bot should shrink in size slowly and move"). A
// room's picture growing back from its band is uncovered downward from its old height instead (a scale would stretch the
// drawing), its height read as the browser reports it after its layout (a ResizeObserver). A change of place (a room, a
// den) has its own way in; under reduced motion the pieces cross-fade.
//
// The chat under it keeps the reader's place (the owner: "tricky if the human decides to just scroll"): read back from its
// end, what's on the screen stays exactly where it was, its scroll moved by as much as its top edge, in the same task as
// the change, before it's drawn. At its end it stays at its end (useChatScroll follows it there).

/** The pieces that move: those a CSS transform of their own places, then each door. */
const SIZED = Object.freeze({ placed: ".mb-amazing__spot, .mb-amazing__name, .mb-amazing__monitor", doors: ".mb-amazing__doors li" });

/** Whether `scroller`, the chat, is read back from its end. @param {HTMLElement} scroller */
const chatAway = (scroller) => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 4;

/**
 * @param {{ header: import("vue").Ref<HTMLElement | null>, look: () => string, place: () => string, inRoom: () => boolean,
 *   reduced: () => boolean }} options `look` names the header's size (and what it shows that moves with it), `place` where
 *   it is: a change of look in the same place is a change of size.
 */
export function useHeaderResize({ header, look, place, inRoom, reduced }) {
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  const onPage = () => typeof Element !== "undefined" && header.value instanceof Element;
  /** The pieces that move, each `[element, placed]`: `placed` when a CSS transform of its own places it. */
  const pieces = () => (onPage()
    ? [...[...header.value.querySelectorAll(SIZED.placed)].map((element) => [element, true]), ...[...header.value.querySelectorAll(SIZED.doors)].map((element) => [element, false])]
    : []);
  let resized = false;
  let wereAt = null;
  let chatWas = null;
  watch([look, place], ([size, at], [sizeBefore, atBefore]) => {
    resized = at === atBefore && size !== sizeBefore;
    wereAt = resized && !inRoom() ? new Map(pieces().map(([element]) => [element, element.getBoundingClientRect()])) : null;
    const scroller = resized && onPage() ? document.querySelector(".mb-chat__scroller") : null;
    chatWas = scroller && chatAway(scroller) ? { scroller, edge: scroller.getBoundingClientRect().top } : null;
  }, { flush: "pre" });
  watch([look, place], () => {
    if (chatWas) {
      const { scroller, edge } = chatWas;
      chatWas = null;
      scroller.scrollTop = keptInPlace(scroller.scrollTop, edge, scroller.getBoundingClientRect().top);
    }
    if (!wereAt) return;
    const from = wereAt;
    wereAt = null;
    for (const [element, placed] of pieces()) morphFrom(from.get(element), element, { kind: "place", shrinkFirst: false, growLast: false, onTop: placed });
  }, { flush: "post" });
  let seenHeight = 0;
  let sizeWatcher = null;
  function sizeChanged([entry]) {
    const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
    const grew = Math.round(height - seenHeight);
    seenHeight = height;
    if (!resized) return;
    resized = false;
    if (grew <= 0 || reduced() || !inRoom() || !header.value) return;
    header.value.animate([{ clipPath: `inset(0 0 ${grew}px 0)` }, { clipPath: "inset(0 0 0 0)" }], { duration: MOTION.place, easing: EASE });
  }
  onMounted(() => {
    // readable-check: allow method-probe - platform object: there are no observers outside a browser
    if (typeof ResizeObserver === "undefined" || !onPage()) return;
    sizeWatcher = new ResizeObserver(sizeChanged);
    sizeWatcher.observe(header.value);
  });
  onBeforeUnmount(() => sizeWatcher?.disconnect());
}
