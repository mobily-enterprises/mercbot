import { computed, ref, toValue, watch } from "vue";
import { markAllSeen, markCalled, markDismissed, markSeen, nextWaiting, roomCalls, waitingCount, waitingRooms } from "./waitingMarks.js";

/**
 * The waiting model kept live (waitingMarks.js): each room's entry follows the chat list and the loaded messages as
 * realtime news changes them (useChatEvents.js reads a room's row again on its messages, and on its "read" news from
 * the person's other devices), and the room open here is seen. Every place that shows what's waiting reads this one:
 * door and picker marks (`marks`), Mercbot's count (`count`), the pocket's Waiting and While you were away (`rooms`),
 * and calls (`calls`, then `called` and `dismiss`).
 *
 * The first chat list, and the list read after `resume()` (a page coming back, a stream reconnecting), arrive quietly:
 * their news calls without ringing.
 * @param {{
 *   chats: import("vue").MaybeRefOrGetter<Array<object>>,
 *   me: import("vue").MaybeRefOrGetter<string>,
 *   openId: import("vue").MaybeRefOrGetter<string>,
 *   messagesByChat: import("vue").MaybeRefOrGetter<Record<string, Array<object>>>,
 *   markRead: (chatId: string) => unknown,
 *   markAllRead: (chatIds: string[]) => unknown,
 *   now?: () => number
 * }} options `messagesByChat` the messages this page has loaded (the store's); `markRead` tells the server a room
 *   was seen (the store's markSeen), so it's seen on every device; `markAllRead` tells it many rooms were, in one request
 */
export function useWaitingMarks({ chats, me, openId, messagesByChat, markRead, markAllRead, now = () => Date.now() }) {
  const marks = ref({});
  // Quiet until a list has arrived: the page's first, and the first after a resume. Only a list that came ends it: a
  // loaded chat's messages caught up first (a reconnect reads them before the list) leave the list's news quiet.
  let quiet = true;
  let listQuietSince = null;

  watch(() => [toValue(chats), toValue(me), toValue(openId), toValue(messagesByChat)], ([list, person, open, loaded]) => {
    marks.value = nextWaiting(marks.value, list || [], { me: person, openId: open, messagesByChat: loaded || {}, live: !quiet, now: now() });
    if ((list || []).length && list !== listQuietSince) quiet = false;
  }, { immediate: true });

  /** A call showed a room's news. */
  const called = (chatId) => {
    marks.value = markCalled(marks.value, chatId);
  };
  /** A call folded into its room's mark (×). */
  const dismiss = (chatId) => {
    marks.value = markDismissed(marks.value, chatId);
  };
  /** One room seen here, and on the server, so on every device. */
  const seen = (chatId) => {
    marks.value = markSeen(marks.value, chatId);
    markRead(String(chatId));
  };
  /** Mark all seen: every room with something unseen, here and on the server, in one request. */
  function allSeen() {
    const rooms = waitingRooms(marks.value).map((entry) => String(entry.chatId));
    marks.value = markAllSeen(marks.value);
    if (rooms.length) markAllRead(rooms);
  }
  /** The page came back or its stream reconnected: the next list's news calls without ringing. */
  const resume = () => {
    quiet = true;
    listQuietSince = toValue(chats);
  };

  return {
    marks: computed(() => marks.value),
    rooms: computed(() => waitingRooms(marks.value)),
    count: computed(() => waitingCount(marks.value)),
    calls: computed(() => roomCalls(marks.value)),
    called,
    dismiss,
    seen,
    allSeen,
    resume
  };
}
