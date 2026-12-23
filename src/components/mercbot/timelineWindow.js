import { computed, inject, onBeforeUnmount, ref, watch } from "vue";
import { inFrames, movesComing, movesPlayed } from "./morph.js";

// A chat's first draw, newest first (plan item 14): drawing a room's whole conversation at once took one long frame on a
// slow phone (50 messages, about 1.5 s at a quarter of the speed). So a chat drawn for the first time shows its newest
// FIRST_DRAWN items, which fill the view with some to spare, and the older ones go in above them a few a frame
// (LATER_EACH_FRAME), the reader kept at the bottom (useChatScroll) or on what they read (the browser's scroll
// anchoring). They start once a room's way in has started, three frames on (the header takes a room two frames after
// its messages are drawn, MercbotAmazingHeader.vue), and wait for the moves then playing, Mercbot's flight in, to end
// (morph.js movesPlayed), from the frame after. Anything that needs every message on the page draws them all at once
// (`whole`, provided by useChatScroll: a place kept to come back to, a message jumped to, Find in chat). With no
// frames (a server's render, the client tests) every item draws at once.
//
// And while a move is coming as a chat is first drawn (morph.js movesComing: Mercbot noted as a room opens), its messages
// are drawn without their actions (React, Reply and More, three of Vuetify's buttons a message, shown only on hover or
// focus: more than a third of the room's setup before the flight), each in a place of the same size, and the actions go
// in with the first older items, after the flight: their garbage, collected mid-flight, took long frames on a slow phone.

/** How many of a chat's newest items its first draw shows. */
const FIRST_DRAWN = 12;
/** How many older items go in a frame afterwards. */
const LATER_EACH_FRAME = 3;
/** How many frames after its first draw a chat's older items start to go in. */
const LATER_AFTER_FRAMES = 3;

/** The key under which a chat panel provides `() => boolean`: whether its timeline must be drawn whole now. */
export const TIMELINE_WHOLE_KEY = Symbol("mercbot.timeline-whole");
/**
 * The key under which a chat panel provides `(count) => void`, told how many of its timeline's oldest items wait to be
 * drawn: while any do, the column's top isn't the chat's, so the panel reads no older page for being near it
 * (useChatScroll, MercbotChatPanel.vue readOlder).
 */
export const TIMELINE_WAITING_KEY = Symbol("mercbot.timeline-waiting");
/** With no chat panel above it, nobody is told. @type {(count: number) => void} */
export const NO_WAITING_TOLD = () => {};

/**
 * The items a timeline draws now, newest first on a chat's first draw, as `{ shown, hidden, actionsDrawn }`: `shown` the
 * items drawn, `hidden` how many of the oldest wait (the first shown one's index among all), `actionsDrawn` whether
 * their actions are drawn yet.
 * @param {{ items: () => Array<object>, chat: () => string, whole?: () => boolean }} options
 */
export function useTimelineWindow({ items, chat, whole = () => false }) {
  const waiting = ref(0);
  const actionsDrawn = ref(true);
  // readable-check: allow method-probe - platform object: there are no frames outside a browser
  const framed = typeof requestAnimationFrame === "function";
  let drawnFor = null;
  // Each draw's own number: a chat drawn again, or the timeline gone, stops the one before going in.
  let drawing = 0;
  let cancelFrame = null;
  const later = (frames, then) => {
    cancelFrame = inFrames(frames, () => {
      cancelFrame = null;
      then();
    });
  };
  function stop() {
    drawing += 1;
    cancelFrame?.();
    cancelFrame = null;
  }
  function goIn(draw) {
    if (draw !== drawing) return;
    waiting.value = Math.max(0, waiting.value - LATER_EACH_FRAME);
    if (waiting.value) later(1, () => goIn(draw));
  }
  watch(() => [chat(), items().length], () => {
    if (!items().length) {
      waiting.value = 0;
      return;
    }
    if (drawnFor === chat()) return;
    drawnFor = chat();
    stop();
    waiting.value = framed ? Math.max(0, items().length - FIRST_DRAWN) : 0;
    const draw = drawing;
    actionsDrawn.value = !(framed && movesComing());
    // The frame after the moves end: their landing frame is theirs. Its second frame callback, as the first one asked
    // for as they end still runs in the landing frame (morph.js movesPlayed). The actions go in with the first older
    // items.
    if (waiting.value || !actionsDrawn.value) {
      later(LATER_AFTER_FRAMES, () => movesPlayed().then(() => draw === drawing && later(2, () => {
        actionsDrawn.value = true;
        goIn(draw);
      })));
    }
  }, { immediate: true });
  onBeforeUnmount(stop);
  const hidden = computed(() => (whole() ? 0 : Math.min(waiting.value, items().length)));
  const shown = computed(() => (hidden.value ? items().slice(hidden.value) : items()));
  /** @type {(count: number) => void} */
  const tellWaiting = inject(TIMELINE_WAITING_KEY, NO_WAITING_TOLD);
  watch(hidden, tellWaiting, { immediate: true, flush: "sync" });
  onBeforeUnmount(() => tellWaiting(0));
  return { shown, hidden, actionsDrawn };
}
