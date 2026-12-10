import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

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
 *   chat?: () => string
 * }} options `chat` names the chat shown: its first messages shown are jumped to, never glided to.
 */
export function useChatScroll({ scroller, column, dock, messages, status, me, chat = () => "" }) {
  const awayFromBottom = ref(false);
  const following = ref(true);
  const unseen = ref(0);
  let gliding = 0;
  // Where the chat was at its last scroll: only a move up is the reader's own. A glide toward the newest message that
  // takes longer than expected (a long way on a phone) still moves down, and never stops the following. Unknown at
  // first, so a first look away from the bottom is the reader's.
  let lastTop = Number.POSITIVE_INFINITY;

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

  // The chat whose messages were last scrolled to. A chat's first messages shown (it has just opened) are jumped to: a
  // glide from the top would pass near it, where the panel reads the page before, for nothing (Speed pass).
  let scrolledFor = null;
  watch(() => [messages().length, status()], () => {
    const opening = messages().length > 0 && scrolledFor !== chat();
    if (messages().length) scrolledFor = chat();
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
  onMounted(() => {
    // A taller box (several lines written) makes room under the last message on the next render: the chat goes to the
    // bottom after it, so the last line never sits under the box (the owner, 10 Dec).
    resizes = new ResizeObserver(() => {
      if (dock.value) dockHeight.value = dock.value.offsetHeight;
      if (following.value) nextTick(() => scrollToBottom("auto"));
    });
    if (column.value) resizes.observe(column.value);
    if (dock.value) resizes.observe(dock.value);
  });
  onBeforeUnmount(() => resizes?.disconnect());

  // A message chosen in the search palette: scrolled to the top, under the header, and ringed in
  // grey for about 1.2s before fading.
  function showMessage(id) {
    const item = column.value?.querySelector(`[data-message-id="${CSS.escape(String(id))}"]`);
    if (!item || !scroller.value) return;
    const top = item.getBoundingClientRect().top - scroller.value.getBoundingClientRect().top + scroller.value.scrollTop;
    scroller.value.scrollTo({ top: Math.max(0, top - 64) });
    item.classList.remove("mb-timeline__item--found");
    void item.offsetWidth;
    item.classList.add("mb-timeline__item--found");
    setTimeout(() => item.classList.remove("mb-timeline__item--found"), 2000);
  }

  return { awayFromBottom, unseen, dockHeight, updateScrollState, scrollToBottom, showMessage };
}
