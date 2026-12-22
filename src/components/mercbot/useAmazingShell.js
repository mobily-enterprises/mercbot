import { computed, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watch } from "vue";
import { amazingActs } from "./amazingActs.js";
import { placeMenu } from "./amazingMenu.js";
import { leavesForOwnChat, ownChatMaker, placeOf } from "./amazingPlaces.js";
import { CHAT_CARD_HOST_KEY, createCardPlaces } from "./chatCardHost.js";
import { chatsApi } from "./chatsApi.js";
import { chatRights } from "./chatMenus.js";
import { chatTitle, directBotOf } from "./chatView.js";
import { CONNECT_LINE_KEY } from "./connectLine.js";
import extensions from "./extensions.js";
import { DOORS_KEY, doorsFor } from "./doorRow.js";
import { announcedMove, provideLayerStack } from "./layerStack.js";
import { useMemberCards } from "./memberCards.js";
import { interrupt } from "./morph.js";
import { shellPreferences } from "./shellPreferences.js";
import { PREVIEW_KEY } from "./previewStage.js";
import { useAmazingStage } from "./useAmazingStage.js";
import { useDraftPreview } from "./useDraftPreview.js";
import { useOpenTarget } from "./useOpenTarget.js";
import { useReturnFocus } from "./useReturnFocus.js";
import { useRoomCalls } from "./useRoomCalls.js";
import { useWaitingMarks } from "./useWaitingMarks.js";
import { useArrivalWelcomes } from "./useArrivalWelcomes.js";
import { takeWelcomeChatMade } from "./amazingWelcome.js";
import { roomCards, startedRoom } from "./roomStarted.js";
import { useWorkLight } from "./useWorkLight.js";

/**
 * Amazing mode's part of the shell (D-322): no sidebar or details, the home's main bot big above the chat, in the mood
 * of the chat open; the person's own chat with Mercbot as home, the places they go to, the one menu, and the cards it
 * opens. Classic never reads any of it: everything here is off unless `shellPreferences.mode` is "amazing".
 * @param {{
 *   team: { bots: import("vue").Ref<Array<import("../../types.js").Bot> | null>, people: import("vue").Ref<object[] | null>,
 *     botById: (botId: string) => import("../../types.js").Bot | null },
 *   chats: import("vue").Ref<Array<import("../../types.js").Chat>>,
 *   publicRooms: import("vue").Ref<Array<import("../../types.js").Chat>>,
 *   me: import("vue").ComputedRef<string>,
 *   manages: import("vue").Ref<boolean>,
 *   archived: { load: () => Promise<unknown> },
 *   currentChat: import("vue").ComputedRef<import("../../types.js").Chat | null>,
 *   currentChatId: () => string,
 *   addressedChatId: import("vue").Ref<string>,
 *   moodByChat: import("vue").Ref<Record<string, string>>,
 *   work: import("../../types.js").ChatWork,
 *   chatPanel: import("vue").Ref<any>,
 *   keepDirectChat: (chat: import("../../types.js").Chat) => void,
 *   selectChat: (chatId: string) => unknown,
 *   reportFailure: import("../../types.js").ReportFailure,
 *   invitations: { invitations: import("vue").Ref<object[]>, loadInvitations: () => Promise<unknown>, changed: import("vue").Ref<number> },
 *   messagesByChat: import("vue").Ref<Record<string, object[]>>,
 *   homes: { list: import("vue").Ref<object[] | null>, current: import("vue").Ref<object | null>, theme: import("vue").Ref<string> },
 *   markRead: (chatId: string) => unknown,
 *   open: Record<string, (...args: any[]) => unknown>,
 *   connect: { busy: import("vue").Ref<boolean>, problem: import("vue").Ref<string>, fromCard: (card: object, choice: unknown) => unknown },
 *   stage: Omit<Parameters<typeof useAmazingStage>[0], "amazing" | "chats" | "currentChatId">
 * }} options `stage` the shell's page, live view and composer, for the stage (useAmazingStage.js); `open` the shell's own
 *   ways of opening things (amazingActs.js), with those Mercbot's Open chips and nudges use too (useOpenTarget.js): page,
 *   botApp, member, details, apps, connectApps, and search taking the words to find; and the open chat's `send` and
 *   `stop`, for a draft's preview (useDraftPreview.js)
 */
export function useAmazingShell({
  team, chats, publicRooms, me, manages, archived, currentChat, currentChatId, addressedChatId, moodByChat, work, chatPanel,
  keepDirectChat, selectChat, reportFailure, invitations, messagesByChat, markRead, homes, open, connect, stage
}) {
  const amazing = computed(() => shellPreferences.mode === "amazing");
  const amazingBot = computed(() => (team.bots.value || []).find((bot) => bot.isMain) || null);

  // Amazing mode's cards (chatCardHost.js): the open chat's place for them, given to every dialog frame in the shell
  // while amazing mode shows, so every form comes up as a card in the chat; or in the tray of what covers the chat (an
  // open page, the computer's full live view), which puts it on top while it's open.
  const cardPlace = shallowRef(null);
  // One way out of everything (layerStack.js): whatever opens over the chat is a layer Back and Escape close, topmost
  // first; the cards get it with their place, and the chat open, so a half-filled card stays with its chat.
  const layers = provideLayerStack({ on: () => amazing.value });
  const cardPlaces = createCardPlaces(cardPlace, () => amazing.value);
  // A card in the chat's own place shows below the header (a room's picture, Mercbot's band) as the page draws it; one in
  // a tray, on a surface over the header, has nothing over it.
  const headerBottom = () => {
    // readable-check: allow method-probe - platform object: there is no page outside a browser
    const header = typeof document === "undefined" ? null : document.querySelector("header.mb-amazing");
    return header ? header.getBoundingClientRect().bottom : null;
  };
  const coveredTo = () => (cardPlaces.element.value === cardPlace.value ? headerBottom() : null);
  provide(CHAT_CARD_HOST_KEY, { ...cardPlaces, coveredTo, chatId: computed(currentChatId), layers: layers.stack });
  function placeCards(element) {
    cardPlace.value = element;
  }

  // Amazing mode's home is the person's own chat with Mercbot (amazingPlaces.js): opened by itself when the person chose
  // no chat, or the one shown has no place of its own; a room, another bot's den and a quiet corner with a person are
  // places they went to, and stay (G-4). The menu's Back opens it from any of them. Everyone has one (G-3): someone who
  // has none yet (added to the home before their first visit) has it made, through a bot's [Message] path, as the home
  // opens.
  // Whether it was made on this page: someone arriving by invitation, whom Mercbot welcomes (plan item 13). The home's
  // page makes it before the shell for someone invited to the home alone (amazingWelcome.js noteWelcomeChat).
  const madeOwnChat = ref(takeWelcomeChatMade());
  const ownChat = ownChatMaker(async (botId) => {
    const { chat } = await chatsApi.direct(botId);
    keepDirectChat(chat);
    madeOwnChat.value = true;
    return chat;
  });
  const leavesHere = () => leavesForOwnChat({ chat: currentChat.value, addressed: Boolean(addressedChatId.value), mainBotId: amazingBot.value?.id });
  async function openOwnChat({ fromRoom = false } = {}) {
    if (!amazing.value || !amazingBot.value) return;
    try {
      const own = await ownChat(chats.value, amazingBot.value.id);
      seedOwnChatBehind(String(own.id));
      if (!amazing.value || (!fromRoom && !leavesHere())) return;
      if (String(own.id) !== currentChatId()) selectChat(String(own.id));
    } catch (error) {
      if (fromRoom || leavesHere()) reportFailure(`Your chat with ${amazingBot.value?.name || "Mercbot"} didn't open. Try again.`, error);
    }
  }
  // A page opened straight on another chat (a notification, a shared link, a routine's chat) has Mercbot's chat put
  // under it in this tab's history, once, as his chat is known: Back lands there rather than leaving (seedDeepEntry).
  let seeded = false;
  function seedOwnChatBehind(ownId) {
    // readable-check: allow method-probe - platform object: there is no page outside a browser
    if (seeded || typeof window === "undefined") return;
    // The chat the address names not known yet (the chats still coming): asked again as they come.
    if (addressedChatId.value && addressedChatId.value !== ownId && currentChatId() !== addressedChatId.value) return;
    seeded = true;
    const here = window.history.state;
    if (!addressedChatId.value || addressedChatId.value === ownId || leavesHere() || !here?.current) return;
    layers.seedBehind({ query: { chat: ownId } });
  }
  watch([amazing, amazingBot, () => chats.value.length], () => openOwnChat());
  onMounted(() => openOwnChat());

  // Which place is open in amazing mode (amazingPlaces.js): "own", "den", "quiet", "room", or "" for none.
  const amazingPlace = computed(() => (amazing.value ? placeOf(currentChat.value, amazingBot.value?.id) : ""));
  // The room open in amazing mode, drawn as its place above the chat; a quiet corner with a person is drawn as one too,
  // its own scene without Mercbot (MercbotRoomScene); null in the person's own chat with Mercbot and in a den.
  const amazingRoom = computed(() => (["room", "quiet"].includes(amazingPlace.value) ? currentChat.value : null));
  // A den's bot (another bot's direct chat), drawn big above it with its own face as Mercbot is in his chat; else null.
  const amazingDen = computed(() => (amazingPlace.value === "den"
    ? team.botById(currentChat.value.directBotId) || directBotOf(currentChat.value)
    : null));
  // Amazing mode's one menu (the owner, 21 Dec 2026: "the same one menu, that changes depending on the context", "SUPER
  // user friendly", "GRAPHICS for each item"; plan item 6): opened by tapping Mercbot (his face above his chat, or in a
  // room), or its ☰ backup. A few big drawn tiles (amazingMenu.js), at most six where the person is and the rest under
  // Everything else…: each the action of one of the place's drawn things (tappables.js: the door back to Mercbot, the
  // "+", the sign's card, the lamp) or one of the menu's own (another room, start one, connect, settings, find, Classic),
  // each doing what Classic's own button does, and each also something to ask Mercbot.
  const menuOpen = ref(false);
  const amazingMenu = computed(() => {
    if (!amazing.value) return { tiles: [], more: [] };
    const chat = currentChat.value;
    // No place of its own (no chat yet, an app's chat): Mercbot's chat's tiles.
    const place = amazingPlace.value || "own";
    return placeMenu({
      place,
      chat,
      title: chat?.title || "",
      guideName: amazingBot.value?.name || "Mercbot",
      rights: chat ? chatRights(chat, { me: me.value, manages: Boolean(manages.value) }) : {},
      canLeave: Boolean(chatPanel.value?.canLeave),
      // Add apps and bots: the setup cards again (plan item 13), for whoever runs the home, where a copy has them on.
      setup: extensions.amazingSetup === true && Boolean(manages.value),
      cardOf: place === "den" ? amazingDen.value?.name || "" : chat?.directPerson?.name || ""
    });
  });
  // The Room card (MercbotRoomCard.vue, amazing mode): Chat details as a card for the chat open, from the menu's This
  // room and, later, the room's name sign (openRoomCard, for the tappable things to call).
  const roomCardOpen = ref(false);
  // The tab it opens on: People, or the cabinet's Files and the clock's Tasks (plan item 29).
  const roomCardTab = ref("people");
  const openRoomCard = (tab = "people") => {
    roomCardTab.value = tab;
    roomCardOpen.value = true;
  };
  // Your accounts (MercbotAccountsCards.vue, amazing mode): the menu's Connect an account opens it straight away (G-9).
  const accountsOpen = ref(false);
  // Go to a room's card (MercbotRoomPicker.vue): every place the person can go but the one open, as the sidebar knows
  // them (roomPickerSections.js), each brought back with the sidebar's own commands; the attic is read as the card opens.
  const roomsOpen = ref(false);
  const pickableRooms = computed(() => ({
    chats: chats.value, publicRooms: publicRooms.value, bots: team.bots.value || [], people: team.people.value || [],
    me: me.value, openId: currentChatId(), manages: Boolean(manages.value)
  }));
  watch(roomsOpen, (shown) => shown && archived.load().catch(() => {}));
  // Amazing mode's cards beyond the Room card (MercbotAmazingCards.vue): which shows and what it shows. The Invitation
  // card, from the menu's Invitations (n); the notice board's pinned card; a person's Take out asked first; a file
  // dropped on a bot offered as its knowledge; the pocket's People, Notifications, Home files and a copy's own card; the
  // Find card (plan item 39), `{ query }` it searches for. Amazing mode has no home switcher to read the invitations: they're read as it shows, and again as the server says
  // they changed.
  const cards = reactive({
    invitations: false, pinned: false, people: false, notifications: false, homeFiles: false, knowledge: null, confirm: null, extra: null, find: null,
    welcome: null, setup: false
  });
  // First visits and arrivals (plan item 13): the welcomes and the setup cards, in Mercbot's chat.
  useArrivalWelcomes({
    chats, amazing, mode: () => shellPreferences.mode, ownChatOpen: () => amazingPlace.value === "own", ownChat: () => currentChat.value, madeOwnChat,
    team, me, manages, guideName: () => amazingBot.value?.name || "Mercbot", homeName: () => homes.current.value?.name || "", cards
  });
  const closeCard = (name) => { cards[name] = typeof cards[name] === "boolean" ? false : null; };
  /** The Find card, searching for `query` ("" for the person's recent places): Find anything's, and show_card find's. */
  const openFind = (query = "") => { cards.find = { query: String(query) }; };
  watch([amazing, invitations.changed], ([on]) => { if (on) invitations.loadInvitations().catch(() => {}); }, { immediate: true });
  // A room a bot's card proposed (roomStarted.js, J16): her Go ahead makes it, and she goes in at once, as into any room.
  let roomsProposed = { chatId: "", cards: [] };
  watch(() => [currentChatId(), roomCards(messagesByChat.value[currentChatId()])], ([chatId, proposed]) => {
    const room = chatId === roomsProposed.chatId ? startedRoom(roomsProposed.cards, proposed) : "";
    roomsProposed = { chatId, cards: proposed };
    if (room && amazing.value) selectChat(room);
  }, { deep: true });
  // Mark all seen: the rooms' unread marks cleared on the page at once, as opening one clears its own, then on the server
  // in one request of up to 200 rooms (the route's most), their rows read again on its news.
  const markAllRead = (chatIds) => {
    const seen = new Set(chatIds.map(String));
    chats.value = chats.value.map((chat) => (seen.has(String(chat.id)) ? { ...chat, unread: false, mentioned: false } : chat));
    for (let at = 0; at < chatIds.length; at += 200) chatsApi.markReadMany(chatIds.slice(at, at + 200)).catch(() => {});
  };
  // What waits for the person (useWaitingMarks.js, plan item 15), one model for the shell: the pocket's Waiting, While
  // you were away. Read in amazing mode alone; a page coming back in sight, or its stream connecting again (the shell's
  // useChatEvents onConnected), reads its news quietly (no ringing).
  const waiting = useWaitingMarks({ chats: () => (amazing.value ? chats.value : []), me, openId: currentChatId, messagesByChat, markRead, markAllRead });
  // The work light (useWorkLight.js, plan item 25): each room's work in its screen slot, a ring on its door, a call when
  // work for the person ends elsewhere; "try another way" starts the composer with its line.
  const workLight = useWorkLight({
    on: () => amazing.value, work, chats: () => chats.value, me: () => me.value, currentChatId, messagesByChat: () => messagesByChat.value,
    ask: (line) => staged.ask({ line })
  });
  const cameBack = () => { if (!document.hidden) waiting.resume(); };
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  const page = () => (typeof document === "undefined" ? null : document);
  onMounted(() => page()?.addEventListener("visibilitychange", cameBack));
  onBeforeUnmount(() => page()?.removeEventListener("visibilitychange", cameBack));
  // Mercbot's pocket, in his one menu (MercbotPocket.vue, plan item 16): the person's homes and the one they're in (its
  // name under his), their invitations, dark mode on or not, and the three newest rooms with something waiting unseen.
  const pocket = computed(() => ({
    homeName: homes.current.value?.name || "",
    homes: homes.list.value || [],
    current: homes.current.value?.slug || "",
    invitations: invitations.invitations.value,
    dark: homes.theme.value === "dark",
    waiting: waiting.rooms.value.slice(0, 3).flatMap((entry) => {
      const chat = chats.value.find((each) => String(each.id) === String(entry.chatId));
      return chat ? [{ chatId: String(chat.id), title: chatTitle(chat, me.value), line: entry.line || "" }] : [];
    })
  }));
  // The doors under Mercbot (doorRow.js, plan item 11): the places the person most likely wants next, from the same model.
  provide(DOORS_KEY, {
    on: true,
    doors: computed(() => doorsFor({ chats: chats.value, marks: waiting.marks.value, me: me.value, mainBotId: amazingBot.value?.id, openId: currentChatId(), working: workLight.mine.value }))
  });
  // The stage (useAmazingStage.js, plan item 22): the big screens over the chat, the files among them.
  const staged = useAmazingStage({ amazing, chats, currentChatId, ...stage });
  // A draft's preview on the stage (useDraftPreview.js, plan item 26): its card's Have a look grows it out of the card,
  // changes are asked for in it (the open chat's send, the Builder's Stop), and it loads the draft again in place.
  provide(PREVIEW_KEY, useDraftPreview({
    on: () => amazing.value, currentChatId, messagesByChat: () => messagesByChat.value, light: workLight.of,
    send: (payload) => open.send(payload), stop: (chatId) => open.stop(chatId), openApp: (app, path) => stage.app.open(app, path),
    shown: () => (stage.app ? stage.app.shown()?.slug || "" : "")
  }));
  // The stage put away gives the keyboard back to what opened it (plan item 18), as a card does; the menu does it itself.
  useReturnFocus(() => staged.stage.value.open);
  // Calls from other rooms (useRoomCalls.js, plan item 17), from the same model, drawn by the header over everything.
  useRoomCalls({
    on: () => amazing.value, waiting, chats: () => chats.value, me: () => me.value, currentChatId, messagesByChat: () => messagesByChat.value,
    addressedChatId: () => addressedChatId.value, selectChat, stage: { open: () => staged.stage.value.open, putAway: staged.putAway }, live: () => stage.live.value,
    finished: workLight
  });
  const memberCards = useMemberCards();
  /** Amazing mode's one dispatcher (amazingActs.js): a menu tile's id, or what a drawn thing or the pocket picked. */
  const run = amazingActs({
    currentChatId, selectChat, openRoomCard, cards, open,
    openOwnChat: () => openOwnChat({ fromRoom: true }),
    show: { menu: () => { menuOpen.value = true; }, rooms: () => { roomsOpen.value = true; }, accounts: () => { accountsOpen.value = true; }, files: staged.putFiles,
      find: openFind, ask: (line) => staged.ask({ line }) },
    memberCards,
    askLeave: () => chatPanel.value.askLeave(),
    bots: () => team.bots.value || []
  });
  function amazingAct(picked) {
    menuOpen.value = false;
    return run(picked);
  }
  const amazingMood = computed(() => {
    const mood = moodByChat.value[currentChatId()];
    return mood === "thinking" || mood === "working" ? mood : "idle";
  });

  // Amazing mode's one-account card (connectLine.js): the bot's connect card adds the account and signs it in itself.
  const connectingCard = ref("");
  provide(CONNECT_LINE_KEY, {
    on: amazing,
    cardId: connectingCard,
    busy: connect.busy,
    problem: connect.problem,
    add: (card, choice) => {
      connectingCard.value = String(card.id);
      return connect.fromCard(card, choice);
    }
  });

  // A move Mercbot starts himself (going to a place for the person, go_to): "Going to <place>… Stay here" for a moment
  // before it plays, refused by Stay here, Escape or Back, or the person starting to type (the shell's draft).
  const announced = shallowRef(null);
  let leaveAnnounced = null;
  function stayHere() {
    announced.value?.cancel();
    announced.value = null;
    leaveAnnounced?.();
    leaveAnnounced = null;
  }
  function announceMove(place, go) {
    stayHere();
    announced.value = announcedMove(place, () => {
      announced.value = null;
      leaveAnnounced?.();
      leaveAnnounced = null;
      // A move still playing finishes first, so this one starts from where things really are.
      interrupt();
      go();
    });
    leaveAnnounced = layers.stack.open({ kind: "flight", close: stayHere });
  }
  // What Mercbot was asked to open (useOpenTarget.js, plan items 19 and 37): his lines' Open chips, in either mode, and
  // his nudges, which open it here by the nudge rule, a place he goes to announced first.
  const { onNudge } = useOpenTarget({
    amazing, currentChatId, chats, me, team, homes: homes.list, messagesByChat, draft: stage.draft, announceMove,
    openBotApp: open.botApp, reportFailure,
    ways: {
      selectChat, showPage: open.page, openHome: open.home, roomCard: openRoomCard, details: open.details, putFiles: staged.putFiles,
      botCard: memberCards.openBotCard, personCard: memberCards.openPersonCard, member: open.member, peopleCard: () => { cards.people = true; },
      invite: open.invite, settings: open.settings, accounts: () => { accountsOpen.value = true; }, connectApps: open.connectApps,
      menu: () => { menuOpen.value = true; }, account: open.account, appsHome: open.apps, search: open.search, findCard: openFind,
      setup: () => { cards.setup = true; }
    }
  });

  return {
    amazing, amazingBot, placeCards, amazingMenu, menuOpen, amazingPlace, amazingRoom, amazingDen, amazingMood, amazingAct,
    roomCardOpen, roomCardTab, accountsOpen, cards, closeCard, openFind, waiting, pocket, roomsOpen, pickableRooms, layers, announced, stayHere, onNudge,
    stage: staged.stage, putOnStage: staged.putOnStage, putStageAway: staged.putAway, askAboutStage: staged.ask,
    // Whether the open apps' frames are on the stage (the app on show is, opened from its bubble: plan item 24).
    appsStaged: staged.appsStaged
  };
}
