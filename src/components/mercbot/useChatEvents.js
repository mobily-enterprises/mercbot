import { onBeforeUnmount, onMounted, ref } from "vue";
import { chatsApi } from "./chatsApi.js";
import { homePath } from "./homeApi.js";
import { homeChanges, useHomes } from "./homesApi.js";
import { sharedRead } from "./useTeam.js";
import { heardTyping } from "./useChatTyping.js";

/**
 * News from any server about this person's chats and their home (D-15, D-112): a chat's new messages, someone in it
 * typing (useChatTyping.js), its bots starting and finishing work, a change to the chat itself or its members, a person taking over or handing back a
 * chat's computer, the home's bots and people changing. `store` holds the chats and messages (useChatMessages), `work`
 * the status lines and moods (useChatWork), `team` the home's members (useTeam).
 * @param {{
 *   store: import("../../types.js").ChatMessages,
 *   work: import("../../types.js").ChatWork,
 *   team: ReturnType<typeof import("./useTeam.js").useTeam>,
 *   onDropped: (chatId: string) => void,
 *   onComputer: (news: { chatId: string, control: string | null }) => void,
 *   onRooms: () => void,
 *   onRoom: (chatId: string, chat: object | null) => void,
 *   archived: ReturnType<typeof import("./useArchivedChats.js").useArchivedChats> | null
 * }} options `onDropped` hears of a chat gone for this person, after it's off the list; `onComputer` of who has a
 *   chat's computer now (a person's id, or null for its leader); `onRoom` of one chat as it is now after its news (null
 *   once it's gone), which the public rooms the person isn't in take in or out (chatDirectory.js withFadedRoom);
 *   `onRooms` of a reconnect, so those rooms are read again whole; `archived` the person's archived chats, read again
 *   when one of theirs is archived, unarchived or deleted, and counted again with each list read
 */
export function useChatEvents({ store, work, team, onDropped, onComputer, onRooms, onRoom, archived }) {
  let events = null;
  const { current: here, load: loadHomes } = useHomes();
  // Counts each chat's computer news (chat id → n), so an open computer panel reads it again.
  const computerNews = ref({});

  function drop(chatId) {
    store.dropChat(chatId);
    onDropped(chatId);
  }

  // A chat read again: its row as the server answers it, with its working bots' steps, or off the list once the person
  // can't open it (404). A public room the person isn't in joins the list only once it's open here (a visit); the faded
  // rooms take it in or out either way. News that comes quickly (renamed, then archived) reads it again each time; an
  // older read that answers after a newer one is dropped, but for the archived chats it was for.
  const readsOf = new Map();
  async function readChat(chatId, change = "") {
    const read = (readsOf.get(chatId) || 0) + 1;
    readsOf.set(chatId, read);
    const latest = () => readsOf.get(chatId) === read;
    try {
      const sentAt = performance.now();
      const { chat } = await chatsApi.get(chatId);
      // One of the person's chats archived or unarchived: the archived chats' count, and their first page, again.
      if (chat.place && (change === "archived" || change === "unarchived")) archived.changed().catch(() => {});
      if (!latest()) return;
      if (chat.place || store.knowsChat(chatId)) store.updateChat(chat);
      work.chatFromServer([chat], { sentAt });
      onRoom(chatId, chat);
    } catch (error) {
      if (error?.status !== 404 || !latest()) return;
      drop(chatId);
      onRoom(chatId, null);
    }
  }

  // The whole list read again: news asking for it while a read is on its way shares one more read after it, however
  // much of it comes (D-15).
  const readList = sharedRead(async () => {
    const sentAt = performance.now();
    const { chats, startedAt, archivedCount } = await chatsApi.list({ hidden: true });
    store.mergeChats(chats, startedAt);
    archived.counted(archivedCount);
    work.chatFromServer(chats, { sentAt });
  });

  // A chat's new messages: read only what changed, if it's loaded here; the row again. A chat the list doesn't have
  // (someone started one with this person) brings the whole list.
  async function chatNews(chatId) {
    if (!store.knowsChat(chatId)) return readList();
    await Promise.all([store.catchUp(chatId), readChat(chatId)]);
  }

  // After a reconnect, anything missed meanwhile: the list, each loaded chat from its cursor, and the team (D-19).
  async function catchUpAll() {
    const sentAt = performance.now();
    const [{ chats, startedAt, archivedCount }] = await Promise.all([
      chatsApi.list({ hidden: true }),
      ...Object.keys(store.messagesByChat.value).map(store.catchUp),
      team.load()
    ]);
    store.mergeChats(chats, startedAt);
    archived.counted(archivedCount);
    // The server's whole word on which bots work where, and on what step: a bot whose end this page didn't hear stops.
    work.chatFromServer(chats, { whole: true, sentAt });
    onRooms();
  }

  function onWorking(event) {
    const { chatId, botId, working, status, at = null, forUserId = null } = JSON.parse(event.data);
    if (working) work.workStarted(chatId);
    work.botWorking(chatId, botId, working, forUserId);
    const alreadyWorking = ["attention", "thinking", "working"].includes(work.moodByChat.value[chatId]);
    if (!working && !(work.speakersByChat.value[chatId] || []).length) work.playMood(chatId, [["happy", 5000], ["settled", 3000]]);
    else if (working && !alreadyWorking) work.playMood(chatId, [["attention", 500], ["thinking", 1500], ["working", Infinity]]);
    // The step a working bot is on (stepLine.js), or background work's own words such as learning a taught task: every
    // page of everyone in the chat shows it (R9). Until the bot names its first step, a page shows general wording,
    // until the last working bot stops.
    const stillWorking = (work.speakersByChat.value[chatId] || []).length > 0;
    if (status && working) work.setWork(chatId, status, at);
    else if (working && !work.workByChat.value[chatId]) work.setWork(chatId, "Thinking it over");
    else if (!working && !stillWorking) work.setWork(chatId, "");
    if (!working) work.replyNews(chatId);
  }

  function listen() {
    events = new EventSource(homePath("/bot-events"));
    // After a reconnect (its server went away), catch up on anything missed meanwhile (D-19).
    let connectedBefore = false;
    events.addEventListener("open", () => {
      if (connectedBefore) catchUpAll().catch(() => {});
      connectedBefore = true;
    });
    events.addEventListener("working", onWorking);
    events.addEventListener("typing", (event) => heardTyping(JSON.parse(event.data)));
    events.addEventListener("messages", (event) => {
      const { chatId } = JSON.parse(event.data);
      chatNews(String(chatId)).catch(() => {});
      work.replyNews(String(chatId));
    });
    // A chat made, renamed, archived, unarchived or deleted, or its members changed: told to its people and to anyone
    // just taken out of it, and a public room's to everyone in the home, whose faded rooms change with it. That one chat
    // is read (a new one too, which joins the list), never the person's whole list or every page of the public rooms.
    events.addEventListener("chat", (event) => {
      const { chatId, change } = JSON.parse(event.data);
      if (change !== "deleted") return readChat(String(chatId), change);
      // An archived chat of theirs deleted: the count again (one the store hasn't read may be one too).
      const was = store.chatOf(String(chatId));
      if (was ? was.archivedAt : archived.archivedCount.value) archived.changed().catch(() => {});
      drop(String(chatId));
      onRoom(String(chatId), null);
    });
    // Someone took over a chat's computer, or handed it back (D16): its panel reads it again.
    events.addEventListener("computer", (event) => {
      // `control` is who has it now, `{ userId, since, name }`, or null (computerControl.js tell): passed on as their id.
      const { chatId, control = null } = JSON.parse(event.data);
      const key = String(chatId);
      computerNews.value = { ...computerNews.value, [key]: (computerNews.value[key] || 0) + 1 };
      onComputer({ chatId: key, control: control?.userId == null ? null : String(control.userId) });
    });
    // The home's bots changed (made, changed, archived, unarchived, deleted): told to everyone in the home. A listed
    // chat holding the bot shows its name and face too (its row, a direct chat's title), so then the list is read again.
    events.addEventListener("bot", (event) => {
      const { botId, change } = JSON.parse(event.data);
      const id = String(botId);
      if (change === "deleted") team.dropBot(id);
      else team.loadBots();
      const holds = (chat) => String(chat.directBotId) === id || (chat.bots || []).some((bot) => String(bot.botId) === id);
      if (store.chatsNow().some(holds)) readList().catch(() => {});
    });
    // A home's people changed (D-36). If it changed this person's place in the home open here (removed, or a new role),
    // the page starts again so everything reflects it.
    events.addEventListener("home-changed", async () => {
      const before = here.value;
      await loadHomes({ fresh: true }).catch(() => {});
      const after = here.value;
      if (before && (!after || after.role !== before.role)) window.location.reload();
      else {
        homeChanges.value += 1;
        team.loadPeople();
      }
    });
  }

  onMounted(listen);
  onBeforeUnmount(() => events?.close());
  return { computerNews, readChat };
}
