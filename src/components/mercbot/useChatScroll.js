import { nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from "vue";
import { shellPreferences } from "./shellPreferences.js";
import { TIMELINE_WAITING_KEY, TIMELINE_WHOLE_KEY } from "./timelineWindow.js";

/**
 * How many of the messages after `lastId` are news for the reader: everything but
 * timestamps and their own messages (authored by them). Null when `lastId` isn't among them: another chat is
 * shown now.
 * @param {Array<{ id: string, kind: string, role: string, authorUserId?: string | null }>} messages
 * @param {string | null} lastId the message that was last before
 * @param {string} me the signed-in person's id
 * @returns {number | null}
 */
export function newMessagesAfter(messages, lastId, me) {
  const at = messages.findIndex((message) => message.id === lastId);
  if (at < 0) return null;
  const own = (message) => message.role === "user" && String(message.authorUserId) === String(me);
  return messages.slice(at + 1).filter((message) => message.kind !== "timestamp" && !own(message)).length;
}

/**
 * Each chat's place, kept in memory for this visit (amazing mode: coming back to a chat keeps the person's place in it).
 * `leave` notes where the chat was as the person leaves it: its scroll, whether that was its end, and the newest message
 * then. `arrive` answers the scroll to give back on return, or null to land as a chat opens (at its newest message): when
 * it was left at its end, never left, or something new waits there since (the person's own messages aren't news).
 */
export function scrollPlaces() {
  const places = new Map();
  return {
    /** @param {string} chatId @param {{ top: number, atBottom: boolean, lastId: string | null }} place */
    leave(chatId, place) {
      if (chatId) places.set(chatId, place);
    },
    /** @param {string} chatId @param {Array<object>} messages @param {string} me @returns {number | null} */
    arrive(chatId, messages, me) {
      const place = places.get(chatId);
      if (!place || place.atBottom) return null;
      return newMessagesAfter(messages, place.lastId, me) === 0 ? place.top : null;
    }
  };
}

/**
 * Where a chat scrolled to `scrollTop` scrolls to as its top edge moves from `edgeBefore` to `edgeNow` (px on the page),
 * so what it shows stays where it was on the screen (amazing mode's Mercbot changing size above it, MercbotAmazingHeader.vue).
 * @param {number} scrollTop
 * @param {number} edgeBefore
 * @param {number} edgeNow
 */
export const keptInPlace = (scrollTop, edgeBefore, edgeNow) => Math.max(0, scrollTop + edgeNow - edgeBefore);

/**
 * How the chat glides: smoothly, or at once for someone who asked for less motion (docs/ui-style.md, section 8). Off a
 * page (a server's render) there is no one to ask, and it glides.
 */
const glide = () => (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

/**
 * Following the newest message: the chat follows while the reader is at the bottom, and
 * stops only when they scroll up themselves (a move up, outside the chat's own glide). The chat's own gliding never counts as that, and
 * content that grows afterwards (a picture, a reply landing) is followed too. The space under the
 * last message matches the message box, whatever its height. While the reader is scrolled up,
 * what arrives leaves the view where it is and is counted in `unseen`, for the "new messages" pill;
 * reaching the bottom clears it.
 * @param {{
 *   scroller: import("vue").Ref<HTMLElement | null>,
 *   column: import("vue").Ref<HTMLElement | null>,
 *   dock: import("vue").Ref<HTMLElement | null>,
 *   messages: () => Array<object>,
 *   status: () => string,
 *   me: () => string,
 *   chat?: () => string,
 *   restore?: () => boolean,
 *   whole?: () => boolean
 * }} options `chat` names the chat shown: its first messages shown are jumped to, never glided to. `restore` (amazing
 * mode) gives a chat the person comes back to its place again (scrollPlaces). `whole` says the timeline must have every
 * message on the page now (Find in chat looks through them).
 */
export function useChatScroll({ scroller, column, dock, messages, status, me, chat = () => "", restore = () => shellPreferences.mode === "amazing", whole = () => false }) {
  const awayFromBottom = ref(false);
  const following = ref(true);
  const unseen = ref(0);
  let gliding = 0;
  // Where the chat was at its last scroll: only a move up is the reader's own. A glide toward the newest message that
  // takes longer than expected (a long way on a phone) still moves down, and never stops the following. Unknown at
  // first, so a first look away from the bottom is the reader's.
  let lastTop = Number.POSITIVE_INFINITY;
  // The timeline draws a chat newest first (timelineWindow.js), but whole where a place among the older messages is
  // gone to: a place kept to come back to, a message jumped to, Find in chat.
  const wholeNeeded = ref(false);
  provide(TIMELINE_WHOLE_KEY, () => wholeNeeded.value || whole());
  // How many of the oldest messages the timeline has still to draw (timelineWindow.js keeps it).
  const undrawn = ref(0);
  provide(TIMELINE_WAITING_KEY, (count) => { undrawn.value = count; });

  function updateScrollState() {
    const element = scroller.value;
    if (!element) return;
    const movedUp = element.scrollTop < lastTop - 1;
    lastTop = element.scrollTop;
    awayFromBottom.value = element.scrollHeight - element.scrollTop - element.clientHeight > 4;
    if (!awayFromBottom.value) {
      following.value = true;
      unseen.value = 0;
    } else if (movedUp && Date.now() > gliding) following.value = false;
  }

  function scrollToBottom(behavior = glide()) {
    if (!scroller.value) return;
    gliding = Date.now() + 900;
    following.value = true;
    unseen.value = 0;
    lastTop = scroller.value.scrollTop;
    scroller.value.scrollTo({ top: scroller.value.scrollHeight, behavior });
  }

  // The newest message changes as messages arrive (older pages go in above it), or as another chat is
  // shown, whose messages are no news: switching chats keeps the reader where they were.
  watch(() => messages().at(-1)?.id ?? null, (lastId, previousId) => {
    if (following.value || lastId === previousId) return;
    const news = newMessagesAfter(messages(), previousId, me());
    unseen.value = news === null ? 0 : unseen.value + news;
  });

  // Amazing mode: each chat's place, noted as the person leaves it, with the newest message they had then: at once as
  // the chat changes (sync), before the next chat draws and before what notes the newest message notes the next chat's.
  const places = scrollPlaces();
  let newestShown = messages().at(-1)?.id ?? null;
  // The chat given its place back, which then isn't taken to its newest message as it opens (keepsPlace).
  let placeGivenTo = null;
  watch(chat, (_next, left) => {
    placeGivenTo = null;
    const element = scroller.value;
    if (!restore() || !left || !element) return;
    places.leave(left, {
      top: element.scrollTop, atBottom: element.scrollHeight - element.scrollTop - element.clientHeight <= 4, lastId: newestShown
    });
  }, { flush: "sync" });

  // The chat whose messages were last scrolled to. A chat's first messages shown (it has just opened) are jumped to: a
  // glide from the top would pass near it, where the panel reads the page before, for nothing (Speed pass). In amazing
  // mode a chat the person comes back to shows where they left it, unless something new waits there.
  let scrolledFor = null;
  watch(() => [messages().length, status(), restore() ? chat() : ""], () => {
    const opening = messages().length > 0 && scrolledFor !== chat();
    if (messages().length) scrolledFor = chat();
    newestShown = messages().at(-1)?.id ?? null;
    if (opening) wholeNeeded.value = false;
    if (opening && restore()) {
      const top = places.arrive(chat(), messages(), me());
      wholeNeeded.value = top !== null;
      if (top !== null) {
        placeGivenTo = chat();
        nextTick(() => {
          if (!scroller.value) return;
          gliding = Date.now() + 900;
          following.value = false;
          lastTop = top;
          scroller.value.scrollTo({ top, behavior: "auto" });
          updateScrollState();
        });
        return;
      }
      following.value = true;
    }
    if (!following.value) {
      nextTick(updateScrollState);
      return;
    }
    const behavior = opening ? "auto" : glide();
    nextTick(() => {
      const last = column.value?.querySelector(".mb-timeline > :last-child");
      if (last && last.offsetHeight > scroller.value.clientHeight - 120) {
        // A long message shows from its start; the reader carries on from there.
        gliding = Date.now() + 900;
        last.scrollIntoView({ block: "start", behavior });
        following.value = false;
      } else {
        scrollToBottom(behavior);
      }
    });
  });

  const dockHeight = ref(96);
  let resizes = null;
  /** A card at the chat's end (its place for cards) taller than the chat's view leaves for it, or null. */
  const tallCard = () => {
    const card = column.value?.querySelector(".mb-chat__cards > :last-child");
    return card && scroller.value && card.offsetHeight > scroller.value.clientHeight - 120 ? card : null;
  };
  onMounted(() => {
    // A taller box (several lines written) makes room under the last message on the next render: the chat goes to the
    // bottom after it, so the last line never sits under the box (the owner, 10 Dec). The chat's own window changing
    // size (amazing mode's Mercbot growing to half the screen and back, a window resized) keeps the newest message in
    // view the same way, while the reader is at the end.
    resizes = new ResizeObserver(() => {
      if (dock.value) dockHeight.value = dock.value.offsetHeight;
      if (!following.value) return;
      // A card at the chat's end taller than the room for it (amazing mode: a Room card in a room) shows from its top
      // (chatCardHost.js revealCard), as a long message does: the chat stops following its end rather than pull it away.
      if (tallCard()) following.value = false;
      else nextTick(() => scrollToBottom("auto"));
    });
    if (column.value) resizes.observe(column.value);
    if (dock.value) resizes.observe(dock.value);
    if (scroller.value) resizes.observe(scroller.value);
  });
  onBeforeUnmount(() => resizes?.disconnect());

  // A message chosen in the search palette: scrolled to the top, under the header, and ringed in
  // grey for about 1.2s before fading.
  // One not drawn yet (among the older ones a chat draws after its newest) is drawn, with the whole chat, first.
  function showMessage(id) {
    if (drawnMessage(id)) return showDrawn(id);
    wholeNeeded.value = true;
    return nextTick(() => showDrawn(id));
  }
  const drawnMessage = (id) => column.value?.querySelector(`[data-message-id="${CSS.escape(String(id))}"]`);
  function showDrawn(id) {
    const item = drawnMessage(id);
    if (!item || !scroller.value) return;
    const top = item.getBoundingClientRect().top - scroller.value.getBoundingClientRect().top + scroller.value.scrollTop;
    scroller.value.scrollTo({ top: Math.max(0, top - 64) });
    item.classList.remove("mb-timeline__item--found");
    void item.offsetWidth;
    item.classList.add("mb-timeline__item--found");
    setTimeout(() => item.classList.remove("mb-timeline__item--found"), 2000);
  }

  /** Whether the chat shown was given back the place the person left it at (amazing mode), not to be moved from it. */
  const keepsPlace = () => placeGivenTo !== null && placeGivenTo === chat();

  return { awayFromBottom, unseen, dockHeight, updateScrollState, scrollToBottom, showMessage, keepsPlace, undrawn };
}
