import { computed, provide, ref, toValue, watch } from "vue";
import { WORK_LIGHT_KEY, anotherWayLine, finishedLine, lightOf } from "./workLight.js";

/**
 * The work light kept live (amazing mode, plan item 25; workLight.js has the rules): what each chat's screen slot and
 * door show of the work in it, from what the page already knows of it, never a stream of its own: the bots working in
 * each chat, whom for and the step each is on (useChatWork.js, from the server's "working" events and its chat reads),
 * and the bot's to-do card among the chat's loaded messages (update_todos's "todos" card, updated in place as it ticks
 * steps off). Provided to the slots and the door row under WORK_LIGHT_KEY.
 *
 * Work for the person that ends in a chat they aren't in calls them (`calls`, joined to the room calls by
 * useRoomCalls.js): "ready, have a look", or the step it got stuck on; the call goes once they're there, or on ×
 * (`dismiss`). Work that ended with its turn failed keeps its amber blueprint in the slot until the person picks a
 * chip: Try another way (the composer gets the line, ready to send, as a room's bots answer only when called), or
 * Leave it; or until work starts there again.
 * @param {{
 *   on: () => boolean,
 *   work: Pick<import("../../types.js").ChatWork, "speakersByChat" | "stepsByChat" | "workByChat" | "worksFor" | "endedUnheard">,
 *   chats: () => Array<object>,
 *   me: () => string,
 *   currentChatId: () => string,
 *   messagesByChat: () => Record<string, Array<object>>,
 *   ask: (line: string) => unknown,
 *   now?: () => number
 * }} shell `ask` starts the composer with a line
 */
export function useWorkLight({ on, work, chats, me, currentChatId, messagesByChat, ask, now = Date.now }) {
  const rowOf = (chatId) => (toValue(chats) || []).find((chat) => String(chat.id) === String(chatId)) || null;
  const nameOf = (chatId, botIds) => (rowOf(chatId)?.bots || []).find((bot) => botIds.includes(String(bot.botId)))?.name || "";
  const speakersOf = (chatId) => (work.speakersByChat.value[chatId] || []).map(String);

  // The chats where a bot works for the person now: their doors wear a ring.
  const mine = computed(() => Object.fromEntries(Object.keys(work.speakersByChat.value)
    .filter((chatId) => speakersOf(chatId).length && work.worksFor(chatId, toValue(me)))
    .map((chatId) => [chatId, true])));

  // Work that ended, by chat: `{ at, botIds, bot }`, for the slot's amber; and the chats calling the person about it,
  // `{ at, quiet }`: quiet for work found ended by a reconnect's catch-up (useChatWork endedUnheard), which calls
  // without ringing, as what a page comes back to does (plan item 17).
  const ended = ref({});
  const calling = ref({});
  // Whether each chat's work was the person's: by the time it ends, whom it was for is gone.
  const wasMine = new Map();
  watch(mine, (chatIds) => {
    for (const chatId of Object.keys(chatIds)) wasMine.set(chatId, true);
  }, { immediate: true });

  let before = {};
  watch(() => work.speakersByChat.value, (speakers) => {
    const nextEnded = { ...ended.value };
    const nextCalling = { ...calling.value };
    for (const chatId of new Set([...Object.keys(before), ...Object.keys(speakers)])) {
      const was = (before[chatId] || []).map(String);
      const is = (speakers[chatId] || []).map(String);
      if (is.length && !was.length) {
        delete nextEnded[chatId];
        delete nextCalling[chatId];
      } else if (was.length && !is.length) {
        const at = now();
        nextEnded[chatId] = { at, botIds: was, bot: nameOf(chatId, was) };
        if (wasMine.get(chatId) && String(toValue(currentChatId)) !== chatId) nextCalling[chatId] = { at, quiet: work.endedUnheard(chatId) };
        wasMine.delete(chatId);
      }
    }
    before = speakers;
    ended.value = nextEnded;
    calling.value = nextCalling;
  }, { immediate: true });

  /** Not now: the call about a chat's work goes. */
  const dismiss = (chatId) => {
    const { [String(chatId)]: _gone, ...rest } = calling.value;
    calling.value = rest;
  };
  // The person there: its call has done its job.
  watch(() => String(toValue(currentChatId)), (chatId) => { if (calling.value[chatId]) dismiss(chatId); });

  /** What chat `chatId`'s slot and door show of its work (workLight.js lightOf). */
  function of(chatId) {
    const id = String(chatId);
    const speakers = speakersOf(id);
    const done = ended.value[id];
    const botIds = speakers.length ? speakers : done?.botIds || [];
    const steps = work.stepsByChat.value[id] || {};
    return lightOf({
      working: speakers.length > 0,
      mine: Boolean(mine.value[id]),
      bot: nameOf(id, botIds) || done?.bot || "",
      status: botIds.map((botId) => steps[botId]).find(Boolean) || work.workByChat.value[id] || "",
      messages: (toValue(messagesByChat) || {})[id] || [],
      botIds,
      ended: Boolean(done)
    });
  }

  /** Leave it: the failed work's amber goes. */
  const leave = (chatId) => {
    const { [String(chatId)]: _gone, ...rest } = ended.value;
    ended.value = rest;
  };
  /** Try another way: the composer gets the line asking for it, ready to send. */
  const tryAnotherWay = (chatId) => ask(anotherWayLine(of(chatId).failedStep));

  // Muted, archived and unjoined rooms call for nothing, as the waiting model's don't (waitingMarks.js).
  const listens = (chat) => Boolean(chat) && !chat.visiting && !chat.archivedAt && !(chat.muted ?? chat.place?.muted);
  const calls = computed(() => (toValue(on) ? Object.entries(calling.value) : [])
    .filter(([chatId]) => listens(rowOf(chatId)) && chatId !== String(toValue(currentChatId)))
    .map(([chatId, { at, quiet }]) => ({
      chatId,
      // The bot's name as the page knows it now: a chat the work made may come into the list after the work ended.
      line: finishedLine({ bot: nameOf(chatId, ended.value[chatId]?.botIds || []) || ended.value[chatId]?.bot || "", failedStep: of(chatId).failedStep }),
      at,
      ring: !quiet,
      state: "called",
      arrived: quiet ? "load" : "live",
      callable: true
    })));

  const light = { on: true, of, tryAnotherWay, leave };
  provide(WORK_LIGHT_KEY, light);
  return { ...light, mine, calls, dismiss };
}
