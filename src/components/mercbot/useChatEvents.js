import { onBeforeUnmount, onMounted, ref } from "vue";
import { openStream } from "./eventStream.js";
import { chatsApi } from "./chatsApi.js";
import { homePath } from "./homeApi.js";
import { homeChanges, loadInvitations, useHomes } from "./homesApi.js";
import { sharedRead } from "./useTeam.js";
import { heardAppsNews } from "../apps/appsNotices.js";
import { heardTyping } from "./useChatTyping.js";
import { workRefusals } from "./accountApi.js";
import { movesLanded } from "./morph.js";

/**
 * News from any server about this person's chats and their home (D-15, D-112): a chat's new messages, someone in it
 * typing (useChatTyping.js), its bots starting and finishing work, a change to the chat itself or its members, a person taking over or handing back a
 * chat's computer, the home's bots, people and apps changing, and the person's invitations to homes changing. `store` holds the chats and messages (useChatMessages), `work`
 * the status lines and moods (useChatWork), `team` the home's members (useTeam).
 * @param {{
 *   store: import("../../types.js").ChatMessages,
 *   work: import("../../types.js").ChatWork,
 *   team: ReturnType<typeof import("./useTeam.js").useTeam>,
 *   onDropped: (chatId: string) => void,
 *   onComputer: (news: { chatId: string, control: string | null }) => void,
 *   onRooms: () => void,
 *   onRoom: (chatId: string, chat: object | null) => void,
 *   archived: ReturnType<typeof import("./useArchivedChats.js").useArchivedChats> | null,
 *   onNudge: (news: { chatId: string, open: import("./openTarget.js").OpenAsked, line: string, homeId: string }) => void,
 *   onConnected: () => void
 * }} options `onDropped` hears of a chat gone for this person, after it's off the list; `onComputer` of who has a
 *   chat's computer now (a person's id, or null for its leader); `onRoom` of one chat as it is now after its news (null
 *   once it's gone), which the public rooms the person isn't in take in or out (chatDirectory.js withFadedRoom);
 *   `onRooms` of each connection, the first too, so those rooms are read again whole; `archived` the person's archived
 *   chats, read again when one of theirs is archived, unarchived or deleted, and counted again with each list read;
 *   `onNudge` of Mercbot asking this person's pages to open what they asked for (go_to, show_card; openTarget.js);
 *   `onConnected` of each connection (a reconnection too) before its catch-up reads anything, so what it catches up on
 *   calls without ringing (amazing mode's waiting model, useWaitingMarks.js resume)
 */
export function useChatEvents({ store, work, team, onDropped, onComputer, onRooms, onRoom, archived, onNudge, onConnected }) {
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
  // older read that answers after a newer one is dropped, but for the archived chats it was for. `read` is how the row
  // is read: on its own (chatsApi.get), or with the chat's new messages (chatNews).
  const readsOf = new Map();
  async function readChat(chatId, change = "", read = () => chatsApi.get(chatId)) {
    const turn = (readsOf.get(chatId) || 0) + 1;
    readsOf.set(chatId, turn);
    const latest = () => readsOf.get(chatId) === turn;
    try {
      const sentAt = performance.now();
      const { chat } = await read();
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
  // much of it comes (D-15). A whole list that answers while a move plays (Mercbot's flight into a room) goes in once
  // it has landed (morph.js movesLanded): every row and door drawn from it is drawn again, a long frame mid-flight on a
  // slow phone (plan item 14).
  const readList = sharedRead(async () => {
    const sentAt = performance.now();
    const { chats, startedAt, archivedCount } = await chatsApi.list({ hidden: true });
    await movesLanded();
    store.mergeChats(chats, startedAt);
    archived.counted(archivedCount);
    work.chatFromServer(chats, { sentAt });
  });

  // A chat's new messages: if they're loaded here, only what changed, with the chat's row in the same answer (its
  // preview, the person's unread and "@", a bot's waiting task: what a message changes), so one send's news reads
  // nothing whole again (Speed pass); else the row alone. A chat the list doesn't have (someone started one with this
  // person) brings the whole list.
  async function chatNews(chatId) {
    if (!store.knowsChat(chatId)) return readList();
    if (!store.messagesByChat.value[chatId]) return readChat(chatId);
    return readChat(chatId, "", async () => {
      const chat = await store.catchUp(chatId, { withChat: true });
      return chat ? { chat } : chatsApi.get(chatId);
    });
  }

  // Some of the person's chats read again (a bot in them changed): their rows as the server answers them, a hundred ids to
  // a read; the rest of the list, and its rows, stay as they are.
  async function readChats(ids) {
    const wanted = new Set(ids);
    for (let at = 0; at < ids.length; at += 100) {
      const sentAt = performance.now();
      const { chats } = await chatsApi.list({ hidden: true, ids: ids.slice(at, at + 100) });
      const read = chats.filter((chat) => wanted.has(String(chat.id)));
      store.takeChats(read);
      work.chatFromServer(read, { sentAt });
    }
  }

  // On each connection, anything missed while none was open: the list, each loaded chat from its cursor, and the team
  // (D-19).
  async function catchUpAll() {
    const sentAt = performance.now();
    const [{ chats, startedAt, archivedCount }] = await Promise.all([
      chatsApi.list({ hidden: true }),
      ...Object.keys(store.messagesByChat.value).map(store.catchUp),
      team.load()
    ]);
    // A connection opening as the person goes into a room: its list goes in once Mercbot has landed, as readList's.
    await movesLanded();
    // A chat of the person's in use here that the list no longer has was archived, left or deleted while no stream was
    // open: read as its news would have been, before the list goes in, so the open one never goes for a moment and an
    // archived one stays, archived (2026-12-15).
    const listed = new Set(chats.map((chat) => String(chat.id)));
    const gone = store.chatsNow().filter((chat) => !chat.archivedAt && !chat.visiting && !listed.has(chat.id));
    await Promise.all(gone.map((chat) => readChat(chat.id)));
    store.mergeChats(chats, startedAt);
    archived.counted(archivedCount);
    // The server's whole word on which bots work where, and on what step: a bot whose end this page didn't hear stops.
    work.chatFromServer(chats, { whole: true, sentAt });
    onRooms();
  }

  function onWorking(event) {
    const { chatId, botId, working, status, at = null, forUserId = null, askedBy = null } = JSON.parse(event.data);
    if (working) work.workStarted(chatId);
    work.botWorking(chatId, botId, working, forUserId, status, askedBy);
    const alreadyWorking = ["attention", "thinking", "working"].includes(work.moodByChat.value[chatId]);
    const stillWorking = (work.speakersByChat.value[chatId] || []).length > 0;
    if (!working && !stillWorking) work.playMood(chatId, [["happy", 5000], ["settled", 3000]]);
    else if (working && !alreadyWorking) work.playMood(chatId, [["attention", 500], ["thinking", 1500], ["working", Infinity]]);
    // The step a working bot is on (stepLine.js), or background work's own words such as learning a taught task: every
    // page of everyone in the chat shows it (R9). Until the bot names its first step, a page shows general wording,
    // until the last working bot stops.
    if (status && working) work.setWork(chatId, status, at);
    else if (working && !work.workByChat.value[chatId]) work.setWork(chatId, "Thinking it over");
    else if (!working && !stillWorking) work.setWork(chatId, "");
    if (!working) work.replyNews(chatId);
  }

  function listen() {
    // Each connection catches up on anything said while no stream was open (D-19): after a reconnect (its server went
    // away), and on the first, since the page's list, open chat and team were read before it opened (a ticket and a
    // connection later, slow on a loaded server), so news written meanwhile was never heard (2026-12-08).
    events = openStream(homePath("/bot-events"), {
      open: () => {
        onConnected();
        catchUpAll().catch(() => {});
      },
      working: onWorking,
      typing: (event) => heardTyping(JSON.parse(event.data)),
      messages: (event) => {
        const { chatId } = JSON.parse(event.data);
        chatNews(String(chatId)).catch(() => {});
        work.replyNews(String(chatId));
      },
      // Work for this person refused inside a bot's turn in one of their chats, naming what they have to do (D-281): counted
      // as a refused request is, so a page part that shows why (extensions.js) reads again. Another home's isn't this page's.
      refused: (event) => {
        if (store.knowsChat(String(JSON.parse(event.data).chatId))) workRefusals.value += 1;
      },
      // Mercbot taking this person somewhere or opening a card for them, told to their own pages alone (plan items 19,
      // 37): a page in another of their homes leaves it; this home's acts on it by the nudge rule (openTarget.js).
      nudge: (event) => {
        const news = JSON.parse(event.data);
        if (here.value && String(news.homeId) === String(here.value.id)) onNudge(news);
      },
      // A chat made, renamed, archived, unarchived or deleted, or its members changed: told to its people and to anyone
      // just taken out of it, and a public room's to everyone in the home, whose faded rooms change with it. That one chat
      // is read (a new one too, which joins the list), never the person's whole list or every page of the public rooms.
      // A person hears their chats' news in every home they have open: news naming another home (`homeId`) isn't this
      // page's, whose routes read this home's chats alone.
      chat: (event) => {
        const { chatId, chatIds, change, homeId = null } = JSON.parse(event.data);
        if (homeId !== null && here.value && String(homeId) !== String(here.value.id)) return;
        // Mark all seen (one request for many rooms): their rows read again together; a failed read waits for the next news.
        if (Array.isArray(chatIds)) return readChats(chatIds.map(String).filter((id) => store.knowsChat(id))).catch(() => {});
        if (change !== "deleted") return readChat(String(chatId), change);
        // An archived chat of theirs deleted: the count again (one the store hasn't read may be one too).
        const was = store.chatOf(String(chatId));
        if (was ? was.archivedAt : archived.archivedCount.value) archived.changed().catch(() => {});
        drop(String(chatId));
        onRoom(String(chatId), null);
      },
      // Someone took over a chat's computer, or handed it back (D16): its panel reads it again.
      computer: (event) => {
        // `control` is who has it now, `{ userId, since, name }`, or null (computerControl.js tell): passed on as their id.
        const { chatId, control = null } = JSON.parse(event.data);
        const key = String(chatId);
        computerNews.value = { ...computerNews.value, [key]: (computerNews.value[key] || 0) + 1 };
        onComputer({ chatId: key, control: control?.userId == null ? null : String(control.userId) });
      },
      // The home's bots changed (made, changed, archived, unarchived, deleted): told to everyone in the home. A listed
      // chat holding the bot shows its name and face too (its row, a direct chat's title), so those chats are read again,
      // and only they: the rest of the list, and its rows in the sidebar, stay as they were (Speed pass).
      bot: (event) => {
        const { botId, change } = JSON.parse(event.data);
        const id = String(botId);
        if (change === "deleted") team.dropBot(id);
        else team.loadBots();
        const holds = (chat) => String(chat.directBotId) === id || (chat.bots || []).some((bot) => String(bot.botId) === id);
        const holding = store.chatsNow().filter((chat) => holds(chat) && !chat.archivedAt).map((chat) => chat.id);
        if (holding.length) readChats(holding).catch(() => {});
      },
      // The home's apps changed, from anyone, on any server (D-35, 2026-12-07): an app installed, published, renamed,
      // removed or brought back, or the home's pins. The sidebar reads them again; an open app named takes its version.
      apps: (event) => heardAppsNews(JSON.parse(event.data)),
      // An invitation to this person made, withdrawn, accepted or refused, from any home (D-36): told only to the account it
      // was sent to, whose invitations are read again, so the home switcher's dot and line come and go by themselves.
      invitations: () => loadInvitations({ fresh: true }).catch(() => {}),
      // A home's people changed (D-36). If it changed this person's place in the home open here (removed, or a new role),
      // the page starts again so everything reflects it.
      "home-changed": async () => {
        const before = here.value;
        await loadHomes({ fresh: true }).catch(() => {});
        const after = here.value;
        if (before && (!after || after.role !== before.role)) window.location.reload();
        else {
          homeChanges.value += 1;
          team.loadPeople();
        }
      }
    });
  }

  onMounted(listen);
  onBeforeUnmount(() => events?.close());
  return { computerNews, readChat };
}
