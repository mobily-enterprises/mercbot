<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, provide, ref, shallowRef, watch } from "vue";
import { loadBuilderBot } from "./builderBot.js";
import { useRoute, useRouter } from "vue-router";
import { useWebPlacementContext } from "@jskit-ai/shell-web/client/placement";
import { useAuthStore } from "@jskit-ai/auth-web/client";
import { useShellWebErrorRuntime } from "@jskit-ai/shell-web/client/error";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import MercbotChatPanel from "./MercbotChatPanel.vue";
import { refusedWork, saidByServer } from "./accountApi.js";
import extensions from "./extensions.js";
import MercbotAppBubbles from "./MercbotAppBubbles.vue";
import MercbotAppDock from "./MercbotAppDock.vue";
import MercbotAppSwitcher from "./MercbotAppSwitcher.vue";
import MercbotDrawer from "./MercbotDrawer.vue";
import MercbotAmazingHeader from "./MercbotAmazingHeader.vue";
import MercbotStageHost from "./MercbotStageHost.vue";
import { stageScreenTeleport } from "./stage.js";
import MercbotPageView from "./MercbotPageView.vue";
import MercbotNewChat from "./MercbotNewChat.vue";
import MercbotRoomPicker from "./MercbotRoomPicker.vue";
import MercbotAppDevice from "./MercbotAppDevice.vue";
import MercbotInstallSection from "./MercbotInstallSection.vue";
import MercbotAppsTour from "./tour/MercbotAppsTour.vue";
import MercbotSidebar from "./MercbotSidebar.vue";
import { buildSidebarModel, railOrder, toChatRow, withFadedRoom } from "./chatDirectory.js";
import { BOT_COLOURS } from "@/theme/palettes.js";
import { botFace, chatTitle as roomTitle, computerLine, connectingBotName, leaderLine, leaderOf, readersLine } from "./chatView.js";
import { chatDetailsOf } from "./useChatDetails.js";
import { initialsOf, workingFaces } from "./messageAuthors.js";
import { chatsApi } from "./chatsApi.js";
import { followOpenChat } from "./chatPlace.js";
import { composerPlaceholder } from "./composerPlaceholder.js";
import { currentHome } from "./homeApi.js";
import { showHomeShortcuts } from "./phoneShortcuts.js";
import { showWidgetSummary, widgetSummary } from "./phoneWidget.js";
import { runsInNativeApp } from "./nativeApp.js";
import { followChatWork } from "./phoneActivities.js";
import { homeChanges, useHomes, useInvitations } from "./homesApi.js";
import { DETAILS_MIN, DOCK_MIN } from "./shellGeometry.js";
import { shellPreferences } from "./shellPreferences.js";
import { MERCBOT_INITIALS_KEY, uploadedPicture } from "./shellInitials.js";
import { serverAddress } from "./serverAddress.js";
import { MERCBOT_CHAT_KEY, checkExtensions, createKeyHolds, createNotices } from "./shellChat.js";
import { createComputerPower } from "./computerPower.js";
import MercbotIconButton from "./MercbotIconButton.vue";
import { useAmazingShell } from "./useAmazingShell.js";
import { unnamedChatShown } from "./amazingPlaces.js";
import { useWhileAway } from "./useWhileAway.js";
import { useOffline } from "./useOffline.js";
import { interrupt, movesLanded } from "./morph.js";
import { useAppDock } from "./useAppDock.js";
import { useOpenApp } from "../apps/useOpenApps.js";
import { useChatEvents } from "./useChatEvents.js";
import { useRoomJoin } from "./useRoomJoin.js";
import { useChatMessages } from "./useChatMessages.js";
import { useChatWork } from "./useChatWork.js";
import { useChatActions } from "./useChatActions.js";
import { useConnectApps } from "./useConnectApps.js";
import { useDrafts } from "./useDrafts.js";
import { useSendFromOutside } from "./sendFromOutside.js";
import { useArchivedChats } from "./useArchivedChats.js";
import { useNewChat } from "./useNewChat.js";
import { openedOnce } from "./openedOnce.js";
import { useLiveView } from "./useLiveView.js";
import { useNewBot } from "./useNewBot.js";
import { useOnboarding } from "./useOnboarding.js";
import { useOpenPage } from "./useOpenPage.js";
import { usePreferenceLines } from "./preferencesFromLine.js";
import { usePaletteRunner } from "./usePaletteRunner.js";
import { useTypeAhead } from "./typeAhead.js";
import { followUnlistedChat, useShellAddress } from "./useShellAddress.js";
import { useShellDialogs } from "./useShellDialogs.js";
import { useShellKeys } from "./useShellKeys.js";
import { useShellLayout } from "./useShellLayout.js";
import { useShellTheme } from "./useShellTheme.js";
import { useSidebarCommands } from "./useSidebarCommands.js";
import { useTeam } from "./useTeam.js";

// The signed-in Mercbot shell (D-8, D-112): the sidebar's Rooms, People and Bots (D3), the open chat, New room and
// Invite, and the details beside them. The composables beside it hold each part; the shell joins them and opens the
// dialogs.
const props = defineProps({
  initialChats: { type: Array, required: true },
  initialSections: { type: Array, default: () => [] },
  // How many archived chats the person has: the list at open leaves them out (useArchivedChats).
  initialArchivedCount: { type: Number, default: 0 }
});

// The dialogs and viewers a person may never open in a visit load with their first opening, each in its own chunk, not
// with the home's page (Speed pass): Settings, BotApp Center's Apps window, Add bots, the search palette, a chat's
// computer, and a file or a view open on its own. A dialog with a v-model is mounted from its first opening on
// (openedOnce), so it opens and closes as before after that. So do the details beside a chat (a member's card, Chat
// details), closed until the person opens them (shellPreferences.detailsOpen), and the Invite, Shortcuts, About and
// connect-explainer dialogs.
const MercbotDetailsPanel = defineAsyncComponent(() => import("./MercbotDetailsPanel.vue"));
const MercbotRoomCard = defineAsyncComponent(() => import("./MercbotRoomCard.vue"));
const MercbotAmazingCards = defineAsyncComponent(() => import("./MercbotAmazingCards.vue"));
const MercbotWhileAway = defineAsyncComponent(() => import("./MercbotWhileAway.vue"));
const MercbotAccountsCards = defineAsyncComponent(() => import("./MercbotAccountsCards.vue"));
const MercbotConnectExplainer = defineAsyncComponent(() => import("./MercbotConnectExplainer.vue"));
const MercbotInviteDialog = defineAsyncComponent(() => import("./MercbotInviteDialog.vue"));
const MercbotShortcutsDialog = defineAsyncComponent(() => import("./MercbotShortcutsDialog.vue"));
const MercbotAboutDialog = defineAsyncComponent(() => import("./MercbotAboutDialog.vue"));
const MercbotAppsModal = defineAsyncComponent(() => import("./MercbotAppsModal.vue"));
const MercbotLiveView = defineAsyncComponent(() => import("./MercbotLiveView.vue"));
const MercbotFileViewer = defineAsyncComponent(() => import("./MercbotFileViewer.vue"));
const MercbotViewViewer = defineAsyncComponent(() => import("@/components/apps/MercbotViewViewer.vue"));
const MercbotNewBotDialog = defineAsyncComponent(() => import("./MercbotNewBotDialog.vue"));
const MercbotSearchPalette = defineAsyncComponent(() => import("./MercbotSearchPalette.vue"));
const MercbotSettingsDialog = defineAsyncComponent(() => import("./MercbotSettingsDialog.vue"));
// Settings in amazing mode: a card of drawn section tiles, each section a card under it (plan item 33).
const MercbotSettingsCards = defineAsyncComponent(() => import("./MercbotSettingsCards.vue"));

const chats = ref(props.initialChats.map(toChatRow));
const sections = ref(props.initialSections);
const editingSectionId = ref("");
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const { context: placementContext } = useWebPlacementContext();
const me = computed(() => String(placementContext.value?.user?.id || ""));
const { current: currentHomeEntry, manages, homes } = useHomes();
const homeName = computed(() => currentHomeEntry.value?.name || "this home");
const errorRuntime = useShellWebErrorRuntime();

// The parts a copy built on Mercbot adds to the shell (extensions.js shellParts): above the open chat's composer
// (place "notice"), or beside the shell's dialogs. A copy written for a shape that's gone stops here, saying so.
checkExtensions(extensions);
const noticeParts = extensions.shellParts.filter((part) => part.place === "notice");
const dialogParts = extensions.shellParts.filter((part) => part.place !== "notice");

function reportFailure(message, cause) {
  // A refused request says the server's own sentence (a missing permission, a conflict, a limit, an archived bot, D-108,
  // work the copy refused, counted for the parts that show why: accountApi.js refusedWork); `message` only when the
  // server said nothing a person can read, with why (accountApi.js saidByServer, which keeps words a part already put
  // through it as they are).
  refusedWork(cause);
  errorRuntime.report({ source: "mercbot.chat", message: saidByServer(cause, message), cause, intent: "action-feedback", severity: "error" });
}

// Offline, as the browser says: a small notice says so until the connection is back (useOffline.js).
const offline = useOffline();

// Inside a phone app, its shortcuts open the home the person is in, its Files and its Apps (phoneShortcuts.js). A tapped
// one is opened by JSKIT's mobile runtime, which listens from the app's start: the shell listening too would open its
// page twice. On the web there are none.
const homeSlug = computed(() => String(route.params.workspaceSlug || currentHome() || ""));
watch(homeSlug, (slug) => showHomeShortcuts(slug).catch(() => {}), { immediate: true });
// And its home-screen widget shows what waits in this home (phoneWidget.js): written when the chats' news changes.
// Only inside a phone app: the web has no widget, so it never reads the chats for one.
const widgetHome = () => ({ slug: homeSlug.value, homeName: homeName.value, chats: chats.value });
const widgetKey = computed(() => (runsInNativeApp() ? JSON.stringify(widgetSummary(widgetHome())) : ""));
watch(widgetKey, (key) => key && showWidgetSummary(widgetHome()).catch(() => {}), { immediate: true });

/** Said in the snackbar, in place of the shell's notice before; `action` ({ label, handler }) is its button. */
const notify = createNotices(errorRuntime);
// The computer switched on and off from its small screen's peek (plan item 12).
const computerPower = createComputerPower({ notify, reportFailure });

const team = useTeam({ homeSlug: currentHome, reportFailure });
team.load();

// The home's public rooms the person isn't in, listed faded: read as the shell opens and after a reconnect; a chat's
// news takes that one room in or out (withFadedRoom). Read while a move plays, they go in once it has landed
// (morph.js movesLanded), as the home's other lists do.
const publicRooms = ref([]);
async function loadPublicRooms() {
  try {
    const read = (await chatsApi.publicRooms()).chats.map(toChatRow);
    await movesLanded();
    publicRooms.value = read;
  } catch {
    // The faded rooms stay as they were until the next news.
  }
}
loadPublicRooms();

// People's +, when a copy built on Mercbot gives one (extensions.js peopleActions): asked once as the sidebar opens.
const peopleActions = shallowRef([]);
Promise.all(extensions.peopleActions.map((action) => (action.visible ? action.visible().catch(() => false) : true)))
  .then((answers) => { peopleActions.value = extensions.peopleActions.filter((_action, at) => answers[at]); });

// Rooms, People and Bots folded, per device and home; each section's "N more" opened, for this visit.
const folded = computed(() => shellPreferences.folded[currentHome()] || {});
const sidebarMore = ref({});

// The apps the person keeps open (D-185, D-202): each in the bar at the foot of the page, the one on show on its own
// screen above it, and on a computer one kept beside the chats; opened from the sidebar, BotApp Center, a chat's card.
const dock = useAppDock({ home: String(route.params.workspaceSlug || currentHome()), router });
const { geometry, detailsShown, showDetails, closeDetails, drawerOpen, toggleCompact, resizeSidebar, resizeDetails, resizeDock } =
  useShellLayout({ dockOpen: () => Boolean(dock.besideApp.value) });
const dockShown = computed(() => !geometry.value.phone && Boolean(dock.besideApp.value));
// The panel beside the chats being dragged back down: the bar says it takes it.
const barReceiving = ref(false);
// An app put on show (from the drawer, on a phone) closes the drawer, as a chat chosen there does. Where the window has
// no room for both the panel beside the chats and the details, the one the person asked for last shows: an app kept
// beside closes the details, the details put that app back in the bar.
watch(() => dock.state.active, (slug) => {
  if (slug) drawerOpen.value = false;
}, { immediate: true });
watch(() => dock.state.beside, (slug) => {
  if (slug && !geometry.value.phone && !geometry.value.dockVisible && geometry.value.detailsVisible) closeDetails();
}, { immediate: true });
watch(detailsShown, (shown) => {
  if (shown && dockShown.value && !geometry.value.dockVisible) dock.openApps.back();
});
const sidebarModel = computed(() => buildSidebarModel({
  chats: chats.value,
  sections: sections.value,
  publicRooms: publicRooms.value,
  // null until they answer, and whether a read failed: People and Bots show them loading or failed, never empty.
  people: team.people.value,
  bots: team.bots.value,
  membersFailed: team.failed.value,
  me: me.value,
  // The chat shown, as the address names it (the chat shown is itself read from this list's order).
  openId: addressedChatId.value || unnamedChatId.value,
  folded: folded.value,
  more: sidebarMore.value,
  hiddenExpanded: shellPreferences.hiddenExpanded,
  archivedExpanded: shellPreferences.archivedExpanded,
  archivedCount: archived.archivedCount.value,
  archivedMore: Boolean(archived.more.value)
}));
const visualOrder = computed(() => (geometry.value.compact ? railOrder(sidebarModel.value) : sidebarModel.value.visualOrder));
// Until the home's people and bots answer, the first chat can't be told: a chat with a bot or a person is listed by their
// row alone. The chat panel waits in its shape meanwhile, rather than saying there are no chats.
const membersLoading = computed(() => sidebarModel.value.members === "loading");
// The sidebar's Try again, when they didn't load, reads them again; every other command is the sidebar's own.
function sidebarCommand(command) {
  return command.name === "loadTeam" ? team.load() : runCommand(command);
}

// The open chat, by id; `currentChat` below says which one it is.
const currentChatId = () => currentChat.value?.id || "";
const store = useChatMessages({ chats, currentChatId });
const { messagesByChat, olderByChat, markSeen } = store;
// The person's archived chats, read when Archived chats is open (as the page opens when it was left open).
const archived = useArchivedChats({
  store,
  count: props.initialArchivedCount,
  onFailure: (error) => reportFailure("Your archived chats didn't load. Open Archived chats again to try again.", error)
});
if (shellPreferences.archivedExpanded) archived.load().catch(() => {});
const work = useChatWork({ store });
const { workByChat, speakersByChat, stepsByChat, askedByChat, moodByChat } = work;
// Bots already working when the page opened show it, and their step, as on the pages open since they started (R9).
work.chatFromServer(chats.value, { whole: true });
// Inside a phone app, a bot's long work in a chat shows as a Live Activity (phoneActivities.js): followed as its steps
// change, and every 15 s so work that stays on one step past a minute starts one. On the web there is none.
const chatTitle = (chatId) => chats.value.find((chat) => String(chat.id) === String(chatId))?.title || "";
// Whether the person shows message text (their notification settings): the Lock Screen's activity follows it.
const textShown = async () => (await (await import("./accountApi.js")).accountApi.push()).settings.showText;
const followWork = () => followChatWork({ work: workByChat.value, titleOf: chatTitle, now: Date.now(), textShown }).catch(() => {});
let workTimer = null;
if (runsInNativeApp()) {
  watch(workByChat, followWork, { deep: true });
  // readable-check: allow released-timers - shared resource: the page's one Live Activity check, released with the shell below
  workTimer = setInterval(followWork, 15_000);
}
onBeforeUnmount(() => clearInterval(workTimer));

const openable = (id) => (id ? chats.value.find((chat) => chat.id === id) || null : null);
// When the home's people and bots didn't load, the person's chats still open: the latest one in use, as the list has it.
// In amazing mode it's Mercbot's own chat instead (amazingPlaces.js unnamedChatShown), as soon as his bot is known.
function firstOpenable() {
  const failed = sidebarModel.value.members === "failed";
  const first = visualOrder.value.find(openable) || (failed ? latestInUse() : "");
  const mainBotId = (team.bots.value || []).find((bot) => bot.isMain)?.id ?? null;
  return failed ? first : unnamedChatShown({ amazing: shellPreferences.mode === "amazing", chats: chats.value, mainBotId, firstInList: first });
}
const latestInUse = () => chats.value
  .filter((chat) => !chat.visiting && !chat.archivedAt && !chat.hidden)
  .reduce((latest, chat) => (!latest || (chat.lastActivityAt || "") > (latest.lastActivityAt || "") ? chat : latest), null)?.id || "";
const firstChatQuery = () => (firstOpenable() ? { chat: firstOpenable() } : {});

/**
 * A direct chat the server made or found for the person, in the list, the drawer closed for it. One the list doesn't
 * have yet is this page's own, so a list read already under way keeps it (mergeChats).
 */
function keepDirectChat(chat) {
  if (store.knowsChat(String(chat.id))) store.updateChat(chat);
  else store.addChat(chat);
  drawerOpen.value = false;
}

/** The person's direct chat with a bot (made the first time), opened: a bot's [Message], and a link naming a bot. */
async function openDirect(botId, replace = false) {
  try {
    const { chat } = await chatsApi.direct(botId);
    keepDirectChat(chat);
    closeNewChat();
    await showChat(String(chat.id), { replace });
  } catch (error) {
    reportFailure("That chat didn't open. Try again.", error);
  }
}

const { addressedChatId, memberKey, chatQuery, showChat, showMember, backToChat } = useShellAddress({
  route,
  router,
  openDirect,
  showDetails,
  shownChatId: currentChatId
});

// The chat shown: the one the address names (a public room the person isn't in too), or with none named the first in
// the list, which stays open whatever another chat's news does to the list (Back to such an address shows it again).
// An empty list has none (D4).
const unnamedChatId = ref("");
const currentChat = computed(() => openable(addressedChatId.value) || openable(unnamedChatId.value) || openable(firstOpenable()));
watch(currentChatId, (chatId) => {
  if (chatId && !openable(addressedChatId.value)) unnamedChatId.value = chatId;
}, { immediate: true });
// A chat's files and computer follow the open chat (chatPlace.js).
followOpenChat(currentChatId);

// A chat the address names that's not on the list (a public room the person isn't in, from Rooms, search or a link):
// read once, and shown. One the person can't open is a 404 (a private chat they're not in), and the first chat opens.
followUnlistedChat({
  addressedChatId,
  listed: (chatId) => Boolean(openable(chatId)),
  readChat: async (chatId) => {
    const [sentAt, { chat }] = [performance.now(), await chatsApi.get(chatId)];
    store.updateChat(chat);
    work.chatFromServer([chat], { sentAt });
  },
  unreadable: (error) => {
    reportFailure(error?.status === 404 ? "That chat isn't there, or it's private." : "That chat didn't open. Try again.", error);
    router.replace({ query: firstChatQuery() });
  }
});

// Opening a faded public room joins it, so its news reaches the person live.
const { joinShown } = useRoomJoin({ currentChat, store, reportFailure });

// The page loads the person's chats in use (hidden ones too): a draft of a chat neither in it nor archived is forgotten.
// The sidebar shows every chat's draft but the open one's, which is in its message box (useDrafts.js othersDrafts).
const { drafts, currentDraft, othersDrafts: sidebarDrafts } = useDrafts({
  currentChatId,
  listed: {
    chatIds: props.initialChats.map((chat) => String(chat.id)),
    archivedAmong: async (chatIds) => (await chatsApi.archived({ ids: chatIds })).chats.map((chat) => String(chat.id))
  }
});
const currentMessages = computed(() => (currentChat.value ? messagesByChat.value[currentChat.value.id] || [] : []));
const botName = (botId) => team.botById(botId)?.name || "";
const { openPage, showPage, closePage } = useOpenPage({ route, router, messages: currentMessages, botName, chatQuery, currentChatId });

// Invite, from a room's header, and by itself right after New room makes a room.
const inviteOpen = ref(false);
const { newChat, starting, openNewChat, continueWithOthers, closeNewChat, changeNewChat, startNewChat } =
  useNewChat({ currentChat, currentDraft, store, showChat, onMade: () => { inviteOpen.value = true; }, reportFailure });
// The composer takes the colour of a chat's one bot, else neutral black.
const accentColor = computed(() => {
  const bots = currentChat.value?.bots || [];
  return bots.length === 1 ? bots[0].color : BOT_COLOURS.Black;
});

const status = computed(() => (currentChat.value ? workByChat.value[currentChat.value.id] || onboardingTiming.value?.status || "" : ""));
// The status line shows the bots that are working in this chat.
// A bot another asked that isn't in the chat shows too, named with the bot that asked it (messageAuthors.js workingFaces).
const statusBots = computed(() => workingFaces(currentChat.value, speakersByChat.value[currentChatId()] || [], {
  asked: askedByChat.value[currentChatId()] || {},
  bots: team.bots.value || []
}));
// Each working bot's own step, by its face's id: with several bots working, the line shows each one's.
const statusSteps = computed(() => stepsByChat.value[currentChatId()] || {});
// Stop on the status line (D-172): shown while a bot works here for this person, whose Stop ends it.
const stoppable = computed(() => Boolean(currentChat.value) && work.worksFor(currentChatId(), me.value));
const statusMood = computed(() => {
  const mood = moodByChat.value[currentChatId()];
  return mood === "thinking" || mood === "attention" ? mood : "working";
});
// The composer's line says who can read what's written (plan 4.4, 8), unless an open card asks for something.
const placeholder = computed(() => {
  if (!currentChat.value) return "";
  return composerPlaceholder({ messages: currentMessages.value, me: me.value, short: geometry.value.phone }) ||
    readersLine(currentChat.value, { me: me.value, homeName: homeName.value, short: geometry.value.phone });
});

const displayName = computed(() => {
  const user = placementContext.value?.user || {};
  return String(user.displayName || user.name || auth.username || "").trim() || "Account";
});
const initials = computed(() => initialsOf(displayName.value));
// The account button's picture, from the user JSKIT's bootstrap keeps in the placement context, which it reads again
// as the person comes back from their settings.
const picture = computed(() => serverAddress(uploadedPicture(placementContext.value?.user)));

// A person's own face in a chat shows their initials.
provide(MERCBOT_INITIALS_KEY, initials);

const chatPanel = ref(null);
// The search palette (Ctrl+K); opening it asks which of the sections a copy adds for some people it offers.
const paletteOpen = ref(false);
// Settings' sections for owners and admins wait for the person's homes before an address naming one is answered.
const managesKnown = computed(() => (homes.value ? manages.value : null));
const { shortcutsOpen, settingsOpen, settingsSection, settingsTaskBot, settingsTaskChat, settingsSections, openSettings, leaveSettings, aboutOpen, findOpen } = useShellDialogs({ route, router, paletteOpen, manages: managesKnown });
// The open chat's page before its oldest loaded message, as the person scrolls up.
const loadOlder = () => store.loadOlder(currentChatId()).catch((error) => reportFailure("Older messages didn't load.", error));
// Find in chat counts the matches in the pages not loaded yet on the server, and brings the pages down to one only
// when the person goes to it.
const findOlder = (text) => store.findOlder(currentChatId(), text);
const loadThrough = (messageId) => store.loadThrough(currentChatId(), messageId)
  .catch((error) => reportFailure("Older messages didn't load.", error));

const { themePreference, setTheme } = useShellTheme({ accentColor, reportFailure });
// A preference change Mercbot made when the person asked is applied here as Settings would, with an Undo on its line.
usePreferenceLines({ me: () => me.value, chatId: currentChatId, messages: currentMessages, theme: { preference: themePreference, set: setTheme } });

// Opening a chat with unread messages puts the "new" divider above the first of them. It stays for this visit and is
// gone the next time the chat is opened.
const unreadAfterByChat = ref({});
watch(currentChatId, (chatId) => {
  const chat = currentChat.value;
  if (!chat) return;
  unreadAfterByChat.value = { ...unreadAfterByChat.value, [chatId]: chat.unread ? chat.readUpTo || "0" : null };
  if (chat.unread) markSeen(chatId);
}, { immediate: true });

/** A chat gone for this person (left, deleted, or one they can no longer open): if it was open, the first one opens. */
function dropChat(chatId) {
  const wasOpen = chatId === currentChatId();
  store.dropChat(chatId);
  if (wasOpen) router.replace({ query: firstChatQuery() });
}
const { computerNews } = useChatEvents({
  store,
  work,
  team,
  onDropped: (chatId) => {
    if (chatId === addressedChatId.value) router.replace({ query: firstChatQuery() });
  },
  onComputer,
  onRooms: loadPublicRooms,
  onRoom: (chatId, chat) => { publicRooms.value = withFadedRoom(publicRooms.value, chatId, chat); },
  archived,
  // What a connection catches up on (a reconnect's above all) calls without ringing (amazing mode, plan item 17).
  onNudge: (news) => amazingNudge(news), onConnected: () => waiting.resume()
});

// Someone else took over the computer this person had open in control: the live view goes back to watching, and says so.
function onComputer(news) {
  if (!computerChanged(news, me.value)) return;
  const who = team.personById(news.control)?.name?.split(/\s+/u)[0] || "Someone";
  notify(`${who} took over the chat's computer.`);
}

function focusComposer() {
  chatPanel.value?.focusComposer();
}
// The focus left on the page, or in an app's frame (an app's screen or the bar's button gone), goes to the chat's
// message box. Without a page (rendered on the server) there is no focus to have lost.
const focusLost = () => typeof document !== "undefined" &&
  (!document.activeElement || document.activeElement === document.body || document.activeElement.tagName === "IFRAME");
const focusComposerIfLost = () => nextTick(() => focusLost() && focusComposer());
// The last app closed from the bar takes the bar with it (D-202): the keyboard's focus, which was on its button, goes to
// the chat's message box rather than to nowhere. So does the app on show going back to the bar, as a button that goes
// to a chat (Ask Builder, a view's Ask) sends it: the chat comes to the front, ready to type in.
watch(() => dock.state.apps.length, (now, before) => {
  if (before && !now) focusComposerIfLost();
});
watch(() => dock.state.active, (now, before) => {
  if (before && !now) focusComposerIfLost();
});

// Edit goes through the chat: the composer gets a request naming the routine, in the chat it's in.
async function editRoutine(routine) {
  if (routine.chatId && String(routine.chatId) !== currentChatId()) await showChat(String(routine.chatId));
  currentDraft.value = `Edit your routine "${routine.name}": `;
  focusComposer();
}

const { onboardingTiming, chooseName } = useOnboarding({ currentChat, store, focusComposer, reportFailure });

const {
  appsOpen, appsSkillId, appsAppId, appsPage, explainerOpen, explainerPlugin, explainerBusy, explainerProblem,
  openApp, openSkill, openSkills, explainConnect, continueConnect, connectFromCard
} = useConnectApps({ reportFailure, currentChat });
/** Not now on a connect card: it closes for good, its bot reading that the person said no. @param {object} card */
function declineConnect(card) {
  const chatId = currentChatId();
  return chatsApi.declineConnectCard(chatId, card.id).then(
    ({ messages }) => messages.forEach((message) => store.replaceMessage(chatId, message)),
    (error) => reportFailure("That card didn't close. Try again.", error)
  );
}

/** A bot's face as a chat has it, else as the home's bots have it. */
function chatBotFace(chatId, botId) {
  const member = openable(String(chatId))?.bots.find((bot) => String(bot.botId) === String(botId));
  if (member) return botFace(member);
  const bot = team.botById(botId);
  return bot ? { id: bot.id, name: bot.name, color: bot.color, shape: bot.shape } : null;
}
/** The face of the bot that leads a chat (D-197), or null. */
function chatLeader(chatId) {
  const leader = leaderOf(openable(String(chatId)));
  return leader ? botFace(leader) : null;
}
const { liveView, liveBot, openComputer, minimise: minimiseLive, restore: restoreLive, takeOver, takeOverFor, handBack, workOnFile, teach, finishTeaching, settleHandover, closeLive, computerChanged,
  peekCorner, movePeek, chatShown } = useLiveView({ store, work, chatBotFace, chatLeader, reportFailure });
// A chat whose computer's small picture was open when it was left shows it again (D-185, amended 2026-12-07).
watch(currentChatId, (chatId) => chatShown(chatId), { immediate: true });
/** A chat's computer opened from its details: to watch, or taken over (D16). */
const openLive = (target) => (target.control ? takeOver(target) : openComputer(target));
// The live view full screen; minimised (D-185) it's a small card at the chat's top right, left of the app beside the chats
// and the details when they show, and the shell's keys work again.
const liveFull = computed(() => (liveView.value && !liveView.value.minimised ? liveView.value : null));
const liveCorner = computed(() => {
  const beside = (geometry.value.dockVisible ? geometry.value.dockWidth : 0) + (detailsShown.value && geometry.value.detailsVisible ? geometry.value.detailsWidth : 0);
  // Its corners are the chats' own: right of the sidebar (a phone's is a drawer) and left of what's beside them.
  const sidebar = geometry.value.phone ? 0 : geometry.value.sidebarWidth;
  return { "--mb-live-right": `${16 + beside}px`, "--mb-live-left": `${16 + sidebar}px` };
});
// Under its name: the bot that runs it, and who can watch it.
const liveWhose = computed(() => {
  const chat = liveView.value ? openable(liveView.value.chatId) : null;
  return chat ? [leaderLine(chat), computerLine(chat, homeName.value)].filter(Boolean).join(" · ") : "";
});
// Who signs in to an app from a connect card (chatView.js connectingBotName).
const explainerBotName = computed(() => connectingBotName(currentChat.value));

const { newBotOpen, creating, createError, newBotTemplate, newBotScreen, openNewBot, openTeams, createBot, addTeam, addBots } = useNewBot({
  team,
  openDirect,
  // In the chat panel's own toast, or the shell's while no chat is open.
  notify: (text) => setTimeout(() => (chatPanel.value ? chatPanel.value.showToast(text) : notify(text)), 600)
});

// A bot from a template or a shared link (D-98): ?template=<code> opens Add bots with it chosen, and leaves the address.
const templateSlug = computed(() => (route.query.template ? String(route.query.template) : ""));
watch(templateSlug, (slug) => {
  if (!slug) return;
  openNewBot(slug);
  const { template: _shown, ...rest } = route.query;
  router.replace({ query: rest });
}, { immediate: true });
const settingsOpened = openedOnce(settingsOpen);
const appsOpened = openedOnce(appsOpen);
const paletteOpened = openedOnce(paletteOpen);
// What's typed after Ctrl+K while the palette is still loading with its first opening is its search as it shows.
const paletteTyped = useTypeAhead({ open: paletteOpen, inside: (event) => event.target instanceof Element && Boolean(event.target.closest(".mb-palette")) });
const newBotOpened = openedOnce(newBotOpen);
const shortcutsOpened = openedOnce(shortcutsOpen);
const aboutOpened = openedOnce(aboutOpen);
const inviteOpened = openedOnce(inviteOpen);
const explainerOpened = openedOnce(explainerOpen);

// The chat, for the parts a copy built on Mercbot adds beside the shell's dialogs, to a bot's card and to the timeline
// (shellChat.js). A part's dialog keeps the keyboard shortcuts away while it's open, as the shell's own dialogs do.
const keyHolds = createKeyHolds();
provide(MERCBOT_CHAT_KEY, Object.freeze({
  appendMessages: store.appendMessages,
  replaceMessage: store.replaceMessage,
  updateChat: store.updateChat,
  openChat: (chatId) => showChat(String(chatId)),
  openPerson: (userId, line) => openPerson(String(userId), line),
  setWork: work.setWork,
  playMood: work.playMood,
  showToast: (text) => chatPanel.value?.showToast(text),
  reportFailure,
  holdKeys: keyHolds.hold,
  held: keyHolds.held
}));

// The welcome chat's "what is this home for?" opens Add bots on Describe what you need ("start") or on its teams.
const openAddBots = (screen) => (screen === "teams" ? openTeams() : openNewBot("", "start"));
const { send, retry, react, answerChoice, settleDraft, answerSecureForm, endVoiceConversation, discuss, stopWork, cancelRequest, copyToClipboard, copyMessage, copyPicture } =
  useChatActions({ currentChat, store, work, reportFailure, notify, openAddBots, me: () => me.value, drafts });
// Amazing mode (D-322, useAmazingShell.js): the home's main bot above the chat, its places, its one menu and its cards.
const { amazing, amazingBot, placeCards, amazingMenu, menuOpen, amazingPlace, amazingRoom, amazingDen, amazingMood, amazingAct, roomCardOpen, roomCardTab, accountsOpen, cards: amazingCards, closeCard, openFind, waiting, pocket, roomsOpen, pickableRooms, layers, announced, stayHere, stage, putOnStage, putStageAway, askAboutStage, appsStaged, onNudge: amazingNudge } = useAmazingShell({
  team, chats, publicRooms, me, manages, archived, currentChat, currentChatId, addressedChatId, moodByChat, work, chatPanel, keepDirectChat, selectChat, reportFailure,
  invitations: { ...useInvitations(), changed: homeChanges }, messagesByChat, markRead: markSeen, homes: { list: homes, current: currentHomeEntry, theme: themePreference },
  open: { newChat: openNewChat, invite: () => { inviteOpen.value = true; }, settings: (section) => openSettings(section), find: () => { findOpen.value = true; },
    search: (query = "") => { paletteOpen.value = true; paletteTyped.text = query; }, command: (entry) => runCommand(entry), computer: openLive, ...computerPower, stop: stopWork, send, home: (slug) => openHome(slug),
    theme: () => setTheme(themePreference.value === "dark" ? "light" : "dark"), account: () => ACTIONS.account(), help: () => openHelp(),
    page: showPage, botApp: (app) => openBotApp(app), member: openMember, details: showDetails, apps: () => openAppsHome(), connectApps: () => ACTIONS.connectApps(), found: (entry) => runPaletteEntry(entry) },
  connect: { busy: explainerBusy, problem: explainerProblem, fromCard: connectFromCard },
  stage: { page: openPage, closePage, live: liveFull, minimiseLive, closeLive, draft: currentDraft, focusComposer, appShown: () => dock.state.active, app: { shown: () => dock.onShow.value, hide: dock.openApps.hide, open: dock.openApps.open } }
});
// While you were away (amazing mode, plan item 20, useWhileAway.js): back on this device after 8 hours or more, Mercbot's
// own chat opens with a card of what waits: the shell's one waiting model's rooms (useAmazingShell.js, useWaitingMarks.js).
const whileAway = useWhileAway({
  amazing, place: amazingPlace, rooms: waiting.rooms, chats, me, allSeen: waiting.allSeen,
  load: {
    plugins: () => import("./pluginsApi.js").then(({ pluginsApi }) => pluginsApi.installed()),
    apps: () => import("../apps/appsApi.js").then(({ appsApi }) => appsApi.list()),
    tasks: () => import("./botsApi.js").then(({ botsApi }) => botsApi.recurringTasks())
  }
});
// One way out (layerStack.js): another chat or page opened takes the history over from the layers still open (the stage
// among them, useAmazingStage.js). A move Mercbot announced stays refused once the person starts typing.
watch(() => route.fullPath, () => layers.navigated());
watch(currentDraft, (draft) => draft && stayHere());
// A complete request left from outside the shell (Explore the differences) is sent as its chat opens, an app in its
// frame asking for the chat open already too.
const { sendWaiting } = useSendFromOutside({ currentChatId, addressedChatId: () => addressedChatId.value, send });
function goFromApp(path) {
  dock.go(path);
  sendWaiting();
}

// Cards a change in a card rewrote, such as a page deleted from a bot's Library, in their chat.
function showChanged({ chatId, messages }) {
  if (!chatId) return;
  for (const message of messages) store.replaceMessage(String(chatId), message);
}

/** The person's private chat with another person (made the first time), opened: their row in People, their [Message]; `line` ready in its box unless one is begun there. Answers whether it opened (a failure is said here). */
async function openPerson(userId, line = "") {
  try {
    const { chat } = await chatsApi.personDirect(userId);
    keepDirectChat(chat);
    if (line && !String(drafts.value[chat.id] ?? "").trim()) drafts.value = { ...drafts.value, [String(chat.id)]: line };
    await showChat(String(chat.id));
    return true;
  } catch (error) {
    reportFailure("That chat didn't open. Try again.", error);
    return false;
  }
}

// A chosen chat is named in the address, so it stays open whatever another chat's news does to the list. Choosing the
// chat already shown adds no history entry. A person or a bot with no chat with the person yet ("person:<id>",
// "bot:<id>") has it made and opened. A chat chosen while an app is on show over the chats shows the chats, the app
// staying in the bar (D-202, amended 2026-12-12).
function selectChat(id) {
  drawerOpen.value = false;
  // In amazing mode the apps open stay open as the person moves around (plan-review gap 2), and a move still playing
  // finishes first, so the next one starts from where things really are (morph.js).
  if (shellPreferences.mode === "amazing") interrupt();
  else dock.openApps.hide();
  if (id.startsWith("person:")) return openPerson(id.slice(7));
  if (id.startsWith("bot:")) return openDirect(id.slice(4));
  // An open page closes too (D-74), and so does a member's card, so choosing the chat shown goes back to it. Choosing a
  // public room left while it's shown joins it again (D-125).
  if (id === currentChat.value?.id) joinShown();
  if (id === route.query.chat && !openPage.value && !memberKey.value) return;
  showChat(id);
}

// On a phone, a dot on the drawer's button says another chat has news (D-36 UX bar).
const otherNews = computed(() => chats.value.some((chat) => chat.unread && !chat.archivedAt && !chat.visiting && chat.id !== currentChatId()));
// And it names the homes that invited the person, whose invitations wait in the drawer's home switcher (which reads them).
const { line: invitedLine } = useInvitations();
const menuLabel = computed(() => ["Your chats", otherNews.value ? "new messages" : "", invitedLine.value].filter(Boolean).join(", "));

function selectIndex(index) {
  const id = visualOrder.value[index];
  if (id) selectChat(id);
}

const { runCommand } = useSidebarCommands({
  sections,
  editingSectionId,
  store,
  team,
  dropChat,
  open: { shortcuts: shortcutsOpen, about: aboutOpen, settings: openSettings },
  copy: copyToClipboard,
  reportFailure,
  homeName: () => homeName.value,
  homeSlug: currentHome,
  more: sidebarMore,
  archived,
  notify
});

// Invite's picks: the people and bots into the open room, in one request.
function invite(picks) {
  runCommand({ name: "invite", args: { chatId: currentChatId(), picks } });
}

// A member's card opens in Details beside the chat, again if it's the one the address names already (a closed card
// tapped again).
function openMember(key) {
  showMember(key);
  showDetails();
}

// New room (D15): Public unless the person picks Private.
function beginNewChat() {
  drawerOpen.value = false;
  openNewChat();
}

// [Message] (plan 4.2): a bot's opens the person's direct chat with it; a person's, the private chat of just the two of
// them, made the first time.
function messageMember(member) {
  return member.kind === "bot" ? openDirect(String(member.bot.id)) : openPerson(String(member.person.id));
}
// What amazing mode's cards (the Room card, MercbotAmazingCards.vue) tell the shell, as Classic's details are answered.
const amazingCardsDo = { command: (entry) => runCommand(entry), "open-page": (page) => showPage(page), "open-chat": selectChat, message: messageMember,
  changed: (bot) => team.updateBot(bot), failure: (error) => reportFailure("That didn't work. Try again.", error), notify: (...said) => notify(...said),
  messages: (changed) => showChanged(changed), "edit-routine": (routine) => editRoutine(routine), "open-computer": (target) => openLive(target) };

// The details beside what's shown (useChatDetails.js chatDetailsOf).
const details = computed(() => chatDetailsOf(memberKey.value, currentChat.value, team));

const paths = usePaths();
const ACTIONS = {
  // Ctrl+K: the search palette, or in amazing mode the Find card (plan item 39).
  search: () => { if (amazing.value) openFind(); else paletteOpen.value = true; },
  newBot: openNewBot,
  newChat: beginNewChat,
  connectApps: () => { appsOpen.value = true; },
  skills: openSkills,
  settings: () => openSettings(),
  // Your account (the palette's): the person's own page, outside the home.
  account: () => router.push(paths.page("/", { surface: "account" })),
  shortcuts: () => { shortcutsOpen.value = !shortcutsOpen.value; },
  toggleCompact,
  toggleDetails: () => (detailsShown.value ? closeDetails() : showDetails()),
  focusComposer,
  find: () => { findOpen.value = true; },
  dictate: () => chatPanel.value?.dictationPress(),
  addSelection: () => chatPanel.value?.addSelection(),
  previousChat: () => selectIndex(visualOrder.value.indexOf(currentChatId()) - 1),
  nextChat: () => selectIndex(visualOrder.value.indexOf(currentChatId()) + 1)
};

// One of the home's own apps found in the palette opens the one way an app opens (D-202); a home, as the home switcher
// opens it; the help centre in a tab of its own, as the account menu's Help does.
const openBotApp = useOpenApp();
const openHome = (slug) => {
  if (slug !== currentHome()) router.push(paths.page("/", { params: { workspaceSlug: slug } }));
};
// The help centre in a tab of its own; searched for `search` (?q=) when the palette found nothing for it.
const openHelp = (search = "") => window.open(`${paths.page("/", { surface: "help" })}${search ? `?q=${encodeURIComponent(search)}` : ""}`, "_blank", "noopener");
// BotApp Center (on the stage in amazing mode), and its Create an app as BotApp Center starts one (startApp), found in
// the palette; both read when chosen, as BotApp Center isn't the chats' to load.
const openAppsHome = () => putOnStage({ kind: "apps" }) || router.push(paths.page("/apps"));
async function startApp() {
  try {
    const [{ appsApi }, intro] = await Promise.all([import("../apps/appsApi.js"), import("../apps/appsIntro.js")]);
    await intro.startApp(router, { chat: paths.page("/"), builder: (await appsApi.builder()).builder });
  } catch (error) {
    reportFailure("The Builder's chat couldn't open.", error);
  }
}
const { foundFile, runPaletteEntry } = usePaletteRunner({
  selectChat, openDirect, openMember, showPage, store, chatPanel, openApp, openBotApp, openAppsHome, startApp, openSettings, openHome, openHelp,
  setTheme, showDetails, actions: ACTIONS, reportFailure
});

const overlays = [shortcutsOpen, settingsOpen, aboutOpen, paletteOpen, newBotOpen, appsOpen, explainerOpen, liveFull, newChat, inviteOpen];
const { positionHints, switchHighlightId } = useShellKeys({
  actions: ACTIONS,
  visualOrder,
  currentChatId,
  selectChat,
  selectIndex,
  paletteOpen,
  overlayOpen: () => overlays.some((overlay) => Boolean(overlay.value)) || keyHolds.held(),
  detailsDismissable: () => shellPreferences.detailsOpen && detailsShown.value && !findOpen.value && !liveFull.value,
  closeDetails,
  releaseDictation: () => chatPanel.value?.dictationRelease()
});
const hints = computed(() => (positionHints.value
  ? Object.fromEntries(visualOrder.value.slice(0, 9).map((id, index) => [id, index + 1]))
  : {}));

// The home's Builder has its own face (builderBot.js).
watch(() => currentHomeEntry.value?.slug, () => loadBuilderBot(), { immediate: true });
</script>

<template>
  <div class="mb-shell">
    <!-- On a phone the shell opens below the invitation to install Mercbot (D-157), at its top: one short bar over an
         open chat or page, so the conversation keeps the screen, and over the chat's shape while the first chat can't be
         told yet (membersLoading), so the bar the chat opens under is there from the start and nothing jumps. -->
    <MercbotInstallSection :compact="Boolean(currentChat || openPage || membersLoading)" />
    <div class="mb-shell__frame" :class="{ 'mb-shell__frame--phone': geometry.phone, 'mb-shell__frame--amazing': amazing }">
      <MercbotDrawer v-if="!amazing" v-model:open="drawerOpen" :phone="geometry.phone">
        <MercbotSidebar
          :model="sidebarModel"
          :sections="sections"
          :current-chat-id="currentChat ? currentChat.id : ''"
          :folded="folded"
          :people-actions="peopleActions"
          :home-name="homeName"
          :me="me"
          :manages="manages"
          :compact="geometry.compact"
          :can-expand="!geometry.railForced"
          :width="geometry.sidebarWidth"
          :hints="hints"
          :switch-highlight-id="switchHighlightId"
          :drafts="sidebarDrafts"
          :moods="moodByChat"
          :hidden-expanded="shellPreferences.hiddenExpanded"
          :archived-expanded="shellPreferences.archivedExpanded"
          :editing-section-id="editingSectionId"
          :display-name="displayName"
          :initials="initials"
          :picture="picture"
          @select="selectChat"
          @command="sidebarCommand"
          @search="paletteOpen = true"
          @new-chat="beginNewChat()"
          @new-bot="openNewBot()"
          @open-member="openMember"
          @connect-apps="appsOpen = true"
          @resize="resizeSidebar"
          @expand="toggleCompact"
        />
      </MercbotDrawer>
      <!-- On a phone a chat's own header has the drawer's button (plan 4.6); an empty list shows this one. -->
      <div v-if="geometry.phone && !openPage && !currentChat && !amazing" class="mb-shell__menu">
        <MercbotIconButton icon="$menu" :label="menuLabel" tone="surface" @click="drawerOpen = true" />
        <span v-if="otherNews || invitedLine" class="mb-shell__menu-dot" aria-hidden="true" />
      </div>
      <!-- Right of the sidebar: the chat, the app kept beside it and the details in a row, and the bar of open apps at the
           foot, whose app on show covers the row (D-202). -->
      <div class="mb-shell__column">
        <!-- Over the chat, below its header, never moving the page or taking a click; the composer stays clear. -->
        <div v-if="offline" class="mb-shell__offline" role="status">You're offline. Mercbot reconnects by itself when you're back.</div>
        <MercbotAmazingHeader
          v-if="amazing"
          :bot="amazingDen || amazingBot"
          :den="Boolean(amazingDen)"
          :state="amazingMood"
          v-model:menu-open="menuOpen"
          :menu="amazingMenu"
          :manages="manages" :pocket="pocket"
          :working="amazingRoom ? speakersByChat[amazingRoom.id] || [] : []"
          :room="amazingRoom" :chat-read="Boolean(currentChat && messagesByChat[currentChat.id])"
          :room-title="amazingRoom ? roomTitle(amazingRoom, me) : ''"
          :me="me" :own-chat="!amazingRoom && currentChat ? String(currentChat.id) : ''"
          @act="amazingAct"
        />
        <!-- A move Mercbot starts himself, announced for a moment first, with the way to refuse it (layerStack.js). -->
        <div v-if="amazing && announced" class="mb-shell__announced">
          <div class="mb-shell__announced-chip" role="status">
            <span>{{ announced.line }}</span>
            <button type="button" class="mb-shell__stay" @click="stayHere">Stay here</button>
          </div>
        </div>
        <div class="mb-shell__row">
          <MercbotChatPanel
            ref="chatPanel"
            v-model:draft="currentDraft"
            :chat="currentChat"
            :messages="currentMessages"
            :loading="membersLoading"
            :people="team.people.value"
            :team-bots="team.bots.value || []"
            :home-name="homeName"
            :manages="manages"
            :phone="geometry.phone"
            :other-news="otherNews"
            :invited="invitedLine"
            :has-older="Boolean(currentChat && olderByChat[currentChat.id])"
            :load-older="loadOlder"
            :find-older="findOlder"
            :load-through="loadThrough"
            :page="amazing ? null : openPage"
            :status="status"
            :status-mood="statusMood"
            :status-bots="statusBots"
            :status-steps="statusSteps"
            :stoppable="stoppable"
            :placeholder="placeholder"
            :unread-after="currentChat ? unreadAfterByChat[currentChat.id] || null : null"
            :column-width="geometry.columnWidth"
            :find-open="findOpen"
            :me="me"
            :has-chats="chats.length > 0"
            :bare="amazing"
            :card-place="placeCards"
            @open-page="showPage"
            @close-page="closePage"
            @new-chat="beginNewChat()"
            @new-bot="openNewBot()"
            @menu="drawerOpen = true"
            @unarchive-bot="runCommand({ name: 'unarchiveBot', args: { botId: $event } })"
            @unarchive-chat="runCommand({ name: 'unarchiveChat', args: { chatId: currentChat.id } })"
            @invite="inviteOpen = true"
            @leave="runCommand({ name: 'leaveChat', args: { chatId: currentChat.id } })"
            @continue-with-others="continueWithOthers(currentChat)"
            @open-direct="openDirect"
            @open-chat="selectChat"
            @open-details="showDetails"
            @close-find="findOpen = false"
            @voice-ended="endVoiceConversation"
            @send="send"
            @failure="(error, words) => reportFailure(words || 'That file didn\'t upload.', error)"
            @answer="answerChoice"
            @take-over="takeOverFor({ ...$event, chatId: currentChat.id }).finally($event.done)"
            @use-computer="workOnFile({ ...$event, chatId: currentChat.id })"
            @open-computer="openComputer({ ...$event, chatId: currentChat.id })"
            @secure-form="answerSecureForm"
            @settle-draft="settleDraft"
            @manage-rules="openSettings('permissions')"
            @settle-handover="settleHandover({ ...$event, chatId: currentChat.id })"
            @react="react"
            @copy="copyMessage"
            @copy-image="copyPicture"
            @retry="retry"
            @teach="teach({ ...$event, chatId: currentChat.id })"
            @open-skill="openSkill"
            @cancel-request="cancelRequest"
            @stop-work="stopWork(currentChat.id)"
            @discuss="discuss"
            @choose="chooseName"
            @connect="explainConnect"
            @decline-connect="declineConnect"
          >
            <template #notice>
              <component :is="part.component" v-for="(part, at) in noticeParts" :key="at" :pulse="currentMessages.length" @open-settings="openSettings" />
            </template>
          </MercbotChatPanel>
          <div v-if="dockShown && !geometry.dockVisible" class="mb-shell__scrim" @click="dock.openApps.back()" />
          <MercbotAppDock
            v-if="dockShown"
            :key="dock.besideApp.value.slug"
            :class="{ 'mb-shell__floating': !geometry.dockVisible }"
            :width="geometry.dockVisible ? geometry.dockWidth : DOCK_MIN"
            :app="dock.besideApp.value"
            :home-base="dock.homeBase.value"
            @close="dock.openApps.close"
            @back="dock.openApps.back()"
            @told="dock.openApps.at"
            @resize="resizeDock"
            @go="goFromApp"
            @dragging="barReceiving = $event"
          />
          <div v-if="detailsShown && details && !geometry.detailsVisible" class="mb-shell__scrim" @click="closeDetails" />
          <MercbotDetailsPanel
            v-if="detailsShown && details"
            :class="{ 'mb-shell__floating': !geometry.detailsVisible }"
            :width="geometry.detailsVisible ? geometry.detailsWidth : geometry.phone ? geometry.chatWidth : DETAILS_MIN"
            :member="details.member"
            :chat="details.chat"
            :chat-messages="details.chat ? messagesByChat[details.chat.id] || [] : []"
            :chats="chats"
            :me="me"
            :home-name="homeName"
            :manages="manages"
            :team-bots="team.bots.value || []"
            :computer-news="computerNews"
            :mood="details.chat ? moodByChat[details.chat.id] || 'idle' : 'idle'"
            v-bind="backToChat"
            @close="closeDetails"
            @resize="resizeDetails"
            @open-page="showPage"
            @open-chat="selectChat"
            @open-member="openMember"
            @message="messageMember"
            @command="runCommand"
            @changed="team.updateBot($event)"
            @failure="reportFailure('That didn\'t work. Try again.', $event)"
            @notify="notify"
            @messages="showChanged"
            @edit-routine="editRoutine"
            @open-computer="openLive"
          />
        </div>
        <MercbotAppBubbles v-if="amazing" :dock="dock" :me="me" :phone="geometry.phone" :beside-width="dockShown && geometry.dockVisible ? geometry.dockWidth : 0" @center="openAppsHome" />
        <MercbotAppSwitcher
          v-if="dock.state.apps.length || dock.pressed.value"
          :apps="dock.state.apps"
          :active="dock.state.active"
          :beside="geometry.phone ? '' : dock.state.beside"
          :live="dock.live.value"
          :home-base="dock.homeBase.value"
          :other-news="otherNews"
          :computer="!geometry.phone"
          :receiving="barReceiving"
          :beside-width="dockShown && geometry.dockVisible ? geometry.dockWidth : 0"
          :opening="dock.pressed.value" :bubbles="amazing" :staged="appsStaged"
          @show="$event ? dock.openApps.show($event) : dock.openApps.hide()"
          @press="dock.press"
          @let-go="dock.openApps.letGo"
          @close="dock.openApps.close"
          @hide="dock.openApps.hide()"
          @told="dock.openApps.at"
          @go="goFromApp"
          @beside="dock.openApps.beside"
        />
        <!-- Amazing mode's stage (P9): BotApp Center, My data, files, the open page and the full live view, over the chat. -->
        <MercbotStageHost v-if="amazing" v-bind="stage" @close="putStageAway" @ask="askAboutStage" @put="putOnStage">
          <MercbotPageView
            v-if="openPage" :key="`${openPage.chatId || ''}:${openPage.botId}:${openPage.path}`" staged v-bind="openPage" :home-name="homeName" :me="me"
            @close="closePage" @toast="(...said) => chatPanel?.showToast(...said)" @failure="reportFailure('That didn\'t work. Try again.', $event)"
          />
        </MercbotStageHost>
      </div>
      <!-- A chat's computer: full screen (in amazing mode moved onto the stage, so its screen stays connected), or minimised
           (D-185) to a card at the chat's top right, placed in this frame. -->
      <Teleport :to="stageScreenTeleport(amazing && Boolean(liveFull)).to" :disabled="stageScreenTeleport(amazing && Boolean(liveFull)).disabled">
        <MercbotLiveView
          v-if="liveView"
          :staged="amazing && Boolean(liveFull)"
          :key="liveView.chatId"
          :style="liveCorner"
          :minimised="liveView.minimised"
          :corner="peekCorner"
          :bot="liveBot"
          :chat-id="liveView.chatId"
          :whose="liveWhose"
          :in-control="liveView.inControl"
          :archived="Boolean(openable(liveView.chatId)?.archivedAt)"
          :handover="Boolean(liveView.handover)"
          :teach="Boolean(liveView.teach)"
          @taught="finishTeaching"
          @failure="reportFailure('That didn\'t work. Try again.', $event)"
          @close="closeLive"
          @minimise="minimiseLive"
          @move="movePeek"
          @restore="restoreLive"
          @take-over="takeOver({ chatId: liveView.chatId })"
          @hand-back="handBack()"
          @done="settleHandover({ message: liveView.handover, outcome: 'done' })"
        />
      </Teleport>
    </div>

    <MercbotViewViewer v-if="foundFile?.kind === 'view'" :slug="foundFile.path" :title="foundFile.name" @close="foundFile = null" />
    <MercbotFileViewer
      v-else-if="foundFile"
      :bot-id="foundFile.botId"
      :chat-id="foundFile.chatId || null"
      :file="{ path: foundFile.path, name: ['chart', 'picture'].includes(foundFile.kind) ? `${foundFile.name}.png` : foundFile.name }"
      @close="foundFile = null"
    />
    <MercbotShortcutsDialog v-if="shortcutsOpened" v-model="shortcutsOpen" />
    <component
      :is="part.component"
      v-for="(part, at) in dialogParts"
      :key="at"
      :chat="currentChat" :place="amazingPlace"
      @notify="notify"
      @failure="reportFailure"
    />
    <!-- Settings: Classic's dialog, or in amazing mode its cards in the chat, driven alike. -->
    <component
      :is="amazing ? MercbotSettingsCards : MercbotSettingsDialog"
      v-if="settingsOpened"
      v-model="settingsOpen"
      v-model:section="settingsSection"
      :theme="themePreference" :display-name="displayName" :initials="initials"
      :me="me" :manages="manages" :home-name="homeName" :task-bot="settingsTaskBot" :task-chat="settingsTaskChat"
      @theme="setTheme"
      @failure="reportFailure('That didn\'t work. Try again.', $event)"
      @notify="notify"
      @connect="settingsOpen = false; openApp($event)"
      @bots-changed="team.loadBots()"
      @open-chat="leaveSettings(() => showChat(String($event)))"
      @open-app="leaveSettings(() => openBotApp({ slug: $event }))"
      @edit-routine="leaveSettings(() => editRoutine($event))"
    />
    <MercbotAboutDialog v-if="aboutOpened" v-model="aboutOpen" @failure="reportFailure('Couldn\'t copy to the clipboard.', $event)" />
    <MercbotAppDevice :new-chat="ACTIONS.newChat" :chats="chats" :me="me" :select-chat="selectChat" :open-chat-id="currentChatId" :attach="(shared) => chatPanel?.addShared(shared)" @failure="reportFailure($event?.said || 'That didn\'t work. Try again.', $event)" />
    <MercbotSearchPalette
      v-if="paletteOpened"
      v-model="paletteOpen"
      :chats="chats.filter((chat) => !chat.visiting)"
      :public-rooms="publicRooms"
      :bots="team.activeBots.value"
      :people="team.people.value || []"
      :me="me"
      :settings-sections="settingsSections"
      :homes="homes || []"
      :theme="themePreference"
      :typed="paletteTyped"
      @run="runPaletteEntry"
    />
    <MercbotRoomCard
      v-if="amazing && currentChat" :open="roomCardOpen" :tab="roomCardTab" :chat="currentChat" :messages="messagesByChat[currentChat.id] || []" :me="me"
      :home-name="homeName" :manages="manages" :computer-news="computerNews" :team-bots="team.bots.value || []" :people="team.people.value || []" :chats="chats"
      :mood="moodByChat[currentChat.id] || 'idle'" v-on="amazingCardsDo" @close="roomCardOpen = false"
    />
    <MercbotAmazingCards
      v-if="amazing" :cards="amazingCards" :close="closeCard" :chat="currentChat" :me="me" :home-name="homeName" :manages="manages"
      :team-bots="team.bots.value || []" :people="team.people.value || []" :chats="chats" :public-rooms="publicRooms" v-on="amazingCardsDo" @go="openHome" @act="amazingAct"
    />
    <!-- Your accounts as cards (amazing mode): the menu's Connect an account opens it; Classic keeps Connect accounts' window. -->
    <MercbotAccountsCards v-if="amazing" :open="accountsOpen" @close="accountsOpen = false" />
    <MercbotRoomPicker v-if="amazing" v-model="roomsOpen" :places="pickableRooms" :sections="sections" :attic-more="Boolean(archived.more.value)" @pick="selectChat" @command="runCommand" />
    <MercbotWhileAway
      v-if="amazing && whileAway.open.value" :open="whileAway.open.value" :summary="whileAway.summary.value" @close="whileAway.close()" @go="selectChat"
      @more="roomsOpen = true" @account="openApp" @apps="openAppsHome()" @routine="(chatId) => (chatId ? selectChat(chatId) : openSettings('recurring-tasks'))"
      @all-seen="whileAway.markAllSeen()"
    />
    <MercbotNewChat
      :choice="newChat"
      :amazing="amazing"
      :bots="team.activeBots.value"
      :home-name="homeName"
      :starting="starting"
      @change="changeNewChat"
      @close="closeNewChat"
      @start="startNewChat"
    />
    <MercbotInviteDialog
      v-if="inviteOpened"
      v-model="inviteOpen"
      :chat="currentChat"
      :people="team.people.value || []"
      :bots="team.bots.value || []"
      :me="me"
      :loading="team.people.value === null || team.bots.value === null"
      @add="invite"
    />
    <MercbotNewBotDialog
      v-if="newBotOpened"
      v-model="newBotOpen"
      :busy="creating"
      :error="createError"
      :template-slug="newBotTemplate"
      :screen="newBotScreen"
      :bots="team.bots.value || []"
      @create="createBot"
      @add-team="addTeam"
      @add-bots="addBots"
    />
    <MercbotAppsModal v-if="appsOpened" v-model="appsOpen" :skill-id="appsSkillId" :app-id="appsAppId" :start-page="appsPage" @failure="reportFailure('That didn\'t work. Try again.', $event)" />
    <MercbotConnectExplainer
      v-if="explainerOpened"
      v-model="explainerOpen"
      :plugin="explainerPlugin"
      :bot-name="explainerBotName"
      :home-name="homeName"
      :busy="explainerBusy"
      :problem="explainerProblem"
      @continue="continueConnect"
    />
    <!-- The apps tour (D-278): once the person's welcome is over, or replayed from Help; never in amazing mode (D-322),
         whose shell has none of the sidebar and bar it points at, and gone if the person switches to it mid-tour. -->
    <MercbotAppsTour
      v-if="!amazing"
      :home="homeSlug"
      :phone="geometry.phone"
      :welcome-step="currentChat?.onboardingStep || ''"
      :chat="currentChat"
      :messages="currentMessages"
      :me="me"
      :bots="team.bots.value || []"
      @drawer="drawerOpen = $event"
      @suggest="currentDraft = $event; focusComposer()"
    />
  </div>
</template>

<style scoped src="./MercbotShell.css"></style>
