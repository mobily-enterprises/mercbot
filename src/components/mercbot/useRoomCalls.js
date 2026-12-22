import { computed, onBeforeUnmount, onMounted, provide, ref, toValue, watch } from "vue";
import { closestElement, pageMatchesMedia } from "@/browser.js";
import { chatOfTap, createLandings, landOnMessage } from "./landing.js";
import { rememberRect } from "./morph.js";
import { CALLS_KEY, CALLS_SHOWN, RING_MS, callView, ringsNow } from "./roomCalls.js";
import { callAnnouncement } from "./sceneWords.js";
import { WAITING } from "./waitingMarks.js";
import { withFinished } from "./workLight.js";

/**
 * No calls, where the shell provides none (a header drawn on its own).
 * @type {{ on: boolean, shown: { readonly value: { calls: Array<object>, more: number } }, quiet: { readonly value: boolean },
 *   rang: { readonly value: number }, announcement: { readonly value: string }, goThere: (chatId: string, element?: Element | null) => void, dismiss: (chatId: string) => void }}
 */
export const NO_CALLS = Object.freeze({
  on: false,
  shown: Object.freeze({ value: Object.freeze({ calls: [], more: 0 }) }),
  quiet: Object.freeze({ value: false }),
  rang: Object.freeze({ value: 0 }),
  announcement: Object.freeze({ value: "" }),
  goThere: () => {},
  dismiss: () => {}
});

/** No finished work to call about, where the shell joins none. */
const NO_FINISHED = Object.freeze({ calls: Object.freeze({ value: [] }), dismiss: () => {} });

/**
 * Calls from other rooms, live (amazing mode, plan item 17; roomCalls.js has the rules, MercbotRoomCall.vue draws them,
 * in the header's top layer): the shell's one waiting model's calls, newest first, each ringing once as it arrives
 * (`shown.calls[].ringing`, for RING_MS) unless the person is busy (`quiet`: the composer has focus, a voice conversation
 * is on, or they drive the computer), when it's a pill that never rings. Each call shown is `called` in the model; ×
 * (`dismiss`) folds it into its room's mark. `rang` counts the rings, so Mercbot wakes. Go there (`goThere`) puts a stage
 * away first, opens the room (the room's picture growing from the call's box, MercbotAmazingHeader.vue) and lands on
 * what waited there (landing.js), as a tapped notification and a page opened straight on a chat land. The newest call
 * heard is said in words (`announcement`, for a polite live region), and Alt+G answers it. Provided to the shell's parts
 * under CALLS_KEY.
 * @param {{
 *   on: () => boolean,
 *   waiting: ReturnType<typeof import("./useWaitingMarks.js").useWaitingMarks>,
 *   chats: () => Array<object>,
 *   me: () => string,
 *   currentChatId: () => string,
 *   messagesByChat: () => Record<string, Array<object>>,
 *   addressedChatId: () => string,
 *   selectChat: (chatId: string) => unknown,
 *   stage: { open: () => boolean, putAway: () => unknown },
 *   live: () => ({ inControl?: boolean } | null),
 *   finished?: { calls: { readonly value: Array<object> }, dismiss: (chatId: string) => void },
 *   now?: () => number
 * }} shell `finished` work done for the person elsewhere (useWorkLight.js, plan item 25: "ready, have a look"), joined
 *   to the model's calls, one a room; `addressedChatId` the chat the page's address named as it opened (a
 *   notification, a link); `live` the
 *   computer's full live view, if open
 */
export function useRoomCalls({ on, waiting, chats, me, currentChatId, messagesByChat, addressedChatId, selectChat, stage, live, finished = NO_FINISHED, now = Date.now }) {
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  const page = () => (typeof document === "undefined" ? null : document);
  const rowOf = (chatId) => (toValue(chats) || []).find((chat) => String(chat.id) === String(chatId)) || null;

  // Busy: typing (the composer focused), talking (a voice conversation's bar is up) or driving the computer.
  const composing = ref(false);
  const talking = ref(false);
  const quiet = computed(() => composing.value || talking.value || Boolean(toValue(live)?.inControl));
  const lookForVoice = () => { talking.value = Boolean(page()?.querySelector(".mb-call")); };
  /** The composer took or lost the focus (and whether a voice conversation is on is looked at again). */
  function typing(focused) {
    composing.value = Boolean(focused);
    lookForVoice();
  }
  const focusMoved = (event) => typing(event.type === "focusin" && Boolean(closestElement(event.target, ".mb-composer__input")));
  // A tap may start or end a voice conversation: its bar is looked for once the tap has done its work.
  const tapped = () => setTimeout(lookForVoice, 0);

  // Ringing: each room's last ring and the news it last showed (roomCalls.js ringsNow), the rooms ringing now.
  const memory = { rungAt: {}, heardAt: {} };
  const ringing = ref({});
  const rang = ref(0);
  const ringTimers = new Set();
  function ring(chatId) {
    memory.rungAt[chatId] = now();
    ringing.value = { ...ringing.value, [chatId]: true };
    rang.value += 1;
    const timer = setTimeout(() => {
      ringTimers.delete(timer);
      const { [chatId]: _done, ...rest } = ringing.value;
      ringing.value = rest;
    }, RING_MS);
    ringTimers.add(timer);
  }

  const callsNow = computed(() => (toValue(on) ? withFinished(waiting.calls.value, finished.calls.value).filter((call) => rowOf(call.chatId)) : []));
  // Each call shown with news it hasn't shown yet: it rings (if it may), the model knows it was called, and the newest
  // is heard in the header's polite live region (plan item 18), which never takes the focus.
  const announcement = ref("");
  watch(callsNow, (calls) => {
    let heardNow = null;
    for (const call of calls.slice(0, CALLS_SHOWN)) {
      const heard = memory.heardAt[call.chatId];
      if (heard != null && call.at <= heard) continue;
      if (!quiet.value && ringsNow(call, memory, now())) ring(call.chatId);
      memory.heardAt[call.chatId] = call.at;
      heardNow ||= call;
      if (call.state === WAITING.NEW) waiting.called(call.chatId);
    }
    if (heardNow) announcement.value = callAnnouncement(callView(heardNow, rowOf(heardNow.chatId), toValue(me)));
  }, { immediate: true });

  const shown = computed(() => ({
    calls: callsNow.value.slice(0, CALLS_SHOWN).map((call) => ({
      ...callView(call, rowOf(call.chatId), toValue(me)),
      ringing: Boolean(ringing.value[call.chatId]) && !quiet.value
    })),
    more: Math.max(0, callsNow.value.length - CALLS_SHOWN)
  }));

  // Landing on what waited, as Go there, a tapped notification or a page opened on a chat moves there.
  const landings = createLandings({
    me: () => toValue(me),
    land: (messageId, wait) => setTimeout(() => landOnMessage(messageId, { reduced: pageMatchesMedia("(prefers-reduced-motion: reduce)") }), wait),
    now
  });
  watch(() => [toValue(currentChatId), (toValue(messagesByChat) || {})[toValue(currentChatId)]?.length || 0], ([chatId]) => {
    landings.arrived({ chatId, messages: (toValue(messagesByChat) || {})[chatId] || [] });
  });
  // A page opened straight on a chat (a notification, a link): its landing, once its row is known.
  const entry = String(toValue(addressedChatId) || "");
  if (entry) {
    const stop = watch(() => rowOf(entry), (row) => {
      if (!row) return;
      landings.expect(entry, row);
      queueMicrotask(() => stop());
    }, { immediate: true });
  }
  // A notification tapped while the page is open (push-web's tap, which opens its chat itself).
  const pushTapped = (event) => {
    const chatId = event.data?.type === "jskit-push-tap" ? chatOfTap(event.data.url) : "";
    if (chatId && toValue(on)) landings.expect(chatId, rowOf(chatId));
  };
  // readable-check: allow method-probe - platform object: a browser without service workers has no notifications to tap
  const worker = () => (typeof navigator === "undefined" ? null : navigator.serviceWorker || null);

  /** Go there: a stage put away first, then the room opened, the call's box noted for the room to grow from. */
  function goThere(chatId, element = null) {
    const id = String(chatId);
    if (element) rememberRect("call", element);
    landings.expect(id, rowOf(id));
    if (stage.open()) stage.putAway();
    selectChat(id);
  }
  /** Not now (×): the call folds into its room's mark. */
  const dismiss = (chatId) => {
    waiting.dismiss(String(chatId));
    finished.dismiss(String(chatId));
  };
  /** Alt+G (plan item 18): Go there on the newest call, from the keyboard, wherever the focus is. */
  function answerKey(event) {
    const newest = callsNow.value[0];
    if (!newest || !event.altKey || event.ctrlKey || event.metaKey || event.code !== "KeyG") return;
    event.preventDefault();
    goThere(newest.chatId, page()?.querySelector(`[data-call="${newest.chatId}"]`) || null);
  }

  onMounted(() => {
    page()?.addEventListener("focusin", focusMoved);
    page()?.addEventListener("focusout", focusMoved);
    page()?.addEventListener("click", tapped, true);
    page()?.addEventListener("keydown", answerKey);
    worker()?.addEventListener("message", pushTapped);
  });
  onBeforeUnmount(() => {
    page()?.removeEventListener("focusin", focusMoved);
    page()?.removeEventListener("focusout", focusMoved);
    page()?.removeEventListener("click", tapped, true);
    page()?.removeEventListener("keydown", answerKey);
    worker()?.removeEventListener("message", pushTapped);
    for (const timer of ringTimers) clearTimeout(timer);
  });

  const calls = { on: true, shown, quiet, rang, announcement, goThere, dismiss };
  provide(CALLS_KEY, calls);
  return { ...calls, typing };
}
