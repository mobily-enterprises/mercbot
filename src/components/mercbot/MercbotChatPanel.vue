<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotChatAvatar from "./MercbotChatAvatar.vue";
import MercbotCallBar from "./MercbotCallBar.vue";
import MercbotTooltip from "./MercbotTooltip.vue";
import { mentionBotsOf, mentionPeopleOf, soleBotOf, useComposerTokens } from "./useComposerTokens.js";
import { hasSeveral, initialsOf } from "./messageAuthors.js";
import { namedText } from "./mentions.js";
import { chatSubtitle, chatTitle, directBotOf, directLine, isDirect, kindIcon, kindLabel, kindMeaning, publicNotice, waitingRoutinesLine } from "./chatView.js";
import { isRoom } from "./chatDirectory.js";
import { chatQuestion, chatRights } from "./chatMenus.js";
import { useDictation } from "./useDictation.js";
import { useFindInChat } from "./useFindInChat.js";
import { fileKind, formatSize } from "./filesApi.js";
import { useComposerFiles } from "./useComposerFiles.js";
import { useFileDrop } from "./fileDrop.js";
import MercbotPlacePicker from "../files/MercbotPlacePicker.vue";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import { useFilePlaces } from "../files/filePlaces.js";
import { useFileTransfer } from "../files/useFileTransfer.js";
import { useChatScroll } from "./useChatScroll.js";
import { useComposerKeys } from "./useComposerKeys.js";
import { useComposerLines } from "./useComposerLines.js";
import { useComposerClearance } from "./composerClearance.js";
import { useSelectionPill } from "./useSelectionPill.js";
import { shellPreferences } from "./shellPreferences.js";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotTimeline from "./MercbotTimeline.vue";
import MercbotTypingDots from "./MercbotTypingDots.vue";
import { typingLine, typingNames, useTypingSignal } from "./useChatTyping.js";
import MercbotArchivedBotBanner from "./MercbotArchivedBotBanner.vue";
import MercbotPageView from "./MercbotPageView.vue";
import MercbotCameraDialog from "./MercbotCameraDialog.vue";
import { choosingAnswered, choosingDone, lostAtStart, lostNotice, noteChoosing } from "./lostPhoto.js";
import { pageMatchesMedia } from "@/browser.js";
import { getNativeSource } from "@jskit-ai/uploads-runtime/client";

const MercbotFileViewer = defineAsyncComponent(() => import("./MercbotFileViewer.vue"));

// Chat panel (D-112, plan 4.4, 4.6): the open chat's header (who's in it, whether it's Public or Private, and a room's
// Invite), timeline and composer, whose line says who can read what's written; and with no chat open, where to start
// (D4). Also find in chat, add selection and mic errors. A public room the person isn't in opens to read and write:
// their first message puts them in it.
const props = defineProps({
  // The open chat's row, or null.
  chat: { type: Object, default: null },
  // Given the element at the end of the conversation where amazing mode's cards go (chatCardHost.js), and null as it goes.
  cardPlace: { type: Function, default: () => {} },
  messages: { type: Array, required: true },
  // The home's people and bots (useTeam), null while they load: the timeline's authors and cards.
  people: { type: Array, default: null },
  teamBots: { type: Array, default: () => [] },
  homeName: { type: String, default: "this home" },
  manages: { type: Boolean, default: false },
  phone: { type: Boolean, default: false },
  // Inside an app's chat (AppBotChat.vue, D-147), or in amazing mode (D-322), where the big Mercbot above is the header:
  // no header of its own, so no room machinery (details, Continue with others, Invite) either.
  bare: { type: Boolean, default: false },
  // On a phone, whether another chat has news (the drawer button's dot).
  otherNews: { type: Boolean, default: false },
  // On a phone, the line naming the homes that invited the person ("" with none): the drawer, where the home switcher is,
  // says it as its dot and in its name, as for news.
  invited: { type: String, default: "" },
  status: { type: String, default: "" },
  statusMood: { type: String, default: "working" },
  placeholder: { type: String, default: "" },
  draft: { type: String, default: "" },
  columnWidth: { type: Number, required: true },
  findOpen: { type: Boolean, default: false },
  statusBots: { type: Array, default: () => [] },
  // Each working bot's step, by bot.
  statusSteps: { type: Object, default: () => ({}) },
  // Whether a bot working now works for the person: Stop on the status line ends it (D-172).
  stoppable: { type: Boolean, default: false },
  unreadAfter: { type: String, default: null },
  // The signed-in person: their own messages are on the right.
  me: { type: String, default: "" },
  // The chat has messages older than these; loadOlder reads the page before them (and reports its own failure).
  hasOlder: { type: Boolean, default: false },
  loadOlder: { type: Function, required: true },
  // Find in chat: the matches in the pages not loaded yet ({ count, newest, oldest }, from the server), and
  // bringing the pages down to a message when the person goes to a match in them.
  findOlder: { type: Function, required: true },
  loadThrough: { type: Function, required: true },
  // A page open in place of the chat (D-74): { botId, chatId, path, title, stamp, botName }, or null.
  page: { type: Object, default: null },
  // With no chat open: whether the shell is still reading the home's chats and members (it holds the chat's shape
  // meanwhile, never saying there are none), and whether the person has chats, none of them open.
  loading: { type: Boolean, default: false },
  hasChats: { type: Boolean, default: false }
});
const emit = defineEmits([
  "open-details", "close-find", "voice-ended", "send", "choose", "connect", "decline-connect",
  "react", "copy", "copy-image", "retry", "teach", "update:draft", "answer",
  "take-over", "use-computer", "secure-form", "settle-draft", "manage-rules", "settle-handover", "open-skill", "cancel-request", "stop-work", "discuss", "open-computer",
  "failure", "open-page", "close-page", "open-direct", "open-chat",
  "new-chat", "new-bot", "menu", "unarchive-bot", "unarchive-chat", "invite", "continue-with-others", "leave"
]);

const chatId = computed(() => props.chat?.id || "");
// The drawer button's name: all a screen reader reads of it, so the news and invitations its dot shows are in it too.
const menuLabel = computed(() => ["Your chats", props.otherNews ? "new messages" : "", props.invited].filter(Boolean).join(", "));
const title = computed(() => (props.chat ? chatTitle(props.chat, props.me) : ""));
const writing = computed(() => Boolean(props.chat));
// Its routines that won't run, as no bot is left to run them (D-197): what the notice above the composer says.
const waitingRoutines = computed(() => waitingRoutinesLine(props.chat));
// A chat's one bot: its colour, its "/" skills, teaching it a task.
const soleBot = computed(() => soleBotOf(props.chat));
const liveBots = computed(() => (props.chat ? props.chat.bots.filter((bot) => !bot.archived).length : 0));
const directBot = computed(() => directBotOf(props.chat));
// A direct chat with a bot that's archived (D-108) is read-only until it's back.
const archivedBot = computed(() => {
  if (!isDirect(props.chat)) return null;
  return props.teamBots.find((bot) => String(bot.id) === String(props.chat.directBotId) && bot.archivedAt) || null;
});
const may = computed(() => (props.chat ? chatRights(props.chat, { me: props.me, manages: props.manages }) : {}));

// Where the composer stands: a banner in its place for a chat that can't be written in now.
const blocked = computed(() => {
  if (!props.chat) return "";
  if (props.chat.archivedAt) return "archived";
  if (archivedBot.value) return "bot-archived";
  return "";
});

// The first-time notice above a public room's composer (plan 8): once per device, until dismissed. A direct chat is
// private.
const notice = computed(() => (
  props.chat && !blocked.value && isRoom(props.chat) && props.chat.kind !== "private" && !shellPreferences.publicNoticeSeen
    ? publicNotice(props.homeName, props.chat)
    : null
));

// Invite (plan 4.6): a room's people bring people and bots in, a public room's too (whoever they invite joins it, so it's
// in their list); anyone brings a bot into a public room. A direct chat, with a bot or with a person, takes no one else.
const inviteLabel = computed(() => {
  if (!props.chat || blocked.value || !isRoom(props.chat)) return "";
  if (may.value.addPeople) return "Invite";
  return props.chat.kind === "public" && may.value.addBots ? "Invite a bot" : "";
});
// Leave room (the owner, 23 Nov 2026: "Make the button obvious"): a labelled button in the header of a public room the
// person is in, asking first, as the details panel's Leave does.
const canLeave = computed(() => Boolean(props.chat) && props.chat.kind === "public" && isRoom(props.chat) && Boolean(may.value.leave));
const leaving = ref(false);
const leaveQuestion = computed(() => (props.chat ? chatQuestion("leave", props.chat, title.value) : null));
function confirmLeave() {
  leaving.value = false;
  emit("leave");
}
// A direct chat with a bot goes on with others in a new room instead (D-114), its person's alone.
const canContinue = computed(() => Boolean(props.chat) && isDirect(props.chat) && !blocked.value);

// A short pill at the bottom right of the chat panel: a step done ("done", with a tick), or something that didn't work
// ("error", with the error mark, read out at once).
const toast = ref("");
const toastTone = ref("done");
let toastTimer = null;
function showToast(text, tone = "done") {
  toast.value = text;
  toastTone.value = tone === "error" ? "error" : "done";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.value = ""; }, 4000);
}

const scroller = ref(null);
const column = ref(null);
const input = ref(null);
const measure = ref(null);
const composerRow = ref(null);
const fileInput = ref(null);
const findInput = ref(null);
const composerFocused = ref(false);
// The shell's snackbar sits above the composer, not over it (composerClearance.js).
const composerBox = ref(null);
const panelBox = ref(null);
useComposerClearance(composerBox, panelBox);

// The draft belongs to the shell so each chat keeps its own unsent text.
const draft = computed({
  get: () => props.draft,
  set: (value) => emit("update:draft", value)
});
const attachments = ref([]);
const quotes = ref([]);
const replyTarget = ref(null);
const lines = ref(1);
// Who else is typing here, just above the box, without moving anything; and telling them while this person types.
const typingText = computed(() => typingLine(typingNames(props.chat, props.me)));
useTypingSignal({ chatId: () => props.chat?.id || "", draft: () => draft.value, alone: () => (props.chat?.people || []).length < 2 });
const hasContent = computed(() => Boolean(draft.value.trim() || attachments.value.length || quotes.value.length));
const stacked = computed(() => lines.value > 1 || attachments.value.length > 0 || quotes.value.length > 0 || Boolean(replyTarget.value));
const columnStyle = computed(() => ({ width: `${props.columnWidth}px` }));
const dock = ref(null);
const composerPlaceholder = computed(() => {
  if (dictating.value) return "Listening…";
  if (replyTarget.value) return "Write your reply";
  if (attachments.value.length) return "Add a note, or just send";
  return props.placeholder || "Write a message";
});

const { measureLines, inputHeight } =
  useComposerLines({ draft, lines, stacked, measure, input, row: composerRow });

const { awayFromBottom, unseen, dockHeight, updateScrollState, scrollToBottom, showMessage, keepsPlace, undrawn } =
  useChatScroll({ scroller, column, dock, messages: () => props.messages, status: () => props.status, me: () => props.me, chat: () => chatId.value, whole: () => props.findOpen });

// A chat opens on its newest page: scrolling near the top reads the page before and puts
// it above, and the reader stays on the message they were reading.
// One read at a time per chat: another chat's, still going after a switch, doesn't hold this one back.
// While the timeline still puts a page's older messages in above its newest (timelineWindow.js), the top is near only
// because they aren't drawn yet: it reads nothing then, and looks again once they all are.
const OLDER_WITHIN_PX = 600;
const readingOlder = new Set();
async function readOlder() {
  const element = scroller.value;
  const reading = chatId.value;
  if (readingOlder.has(reading) || !props.hasOlder || undrawn.value || !element || element.scrollTop > OLDER_WITHIN_PX) return;
  readingOlder.add(reading);
  const fromBottom = element.scrollHeight - element.scrollTop;
  try {
    await props.loadOlder();
    await nextTick();
    if (chatId.value === reading) element.scrollTop = element.scrollHeight - fromBottom;
  } finally {
    readingOlder.delete(reading);
  }
}
function onScroll() {
  updateScrollState();
  readOlder();
}
watch(undrawn, (count) => {
  if (!count) readOlder();
});

watch(chatId, () => {
  stopUploads();
  attachments.value = [];
  quotes.value = [];
  replyTarget.value = null;
  // Another chat opens at its newest message, unless it was given back the place the person left it at (useChatScroll).
  nextTick(() => {
    if (!keepsPlace()) scrollToBottom("auto");
    updateScrollState();
    measureLines();
  });
});

// Mentions and skills in the composer are tokens (useComposerTokens): @ in every chat, "/" with one bot.
const several = computed(() => hasSeveral(props.chat));
const mentionBots = computed(() => mentionBotsOf(props.chat));
// The people @ offers (D-114): the chat's others.
const mentionPeople = computed(() => mentionPeopleOf(props.chat, props.me));
// In a chat of several, the mic is the round accent button.
const filledMic = computed(() => several.value && !hasContent.value);
const composerTokens = useComposerTokens({ draft, input, several, mentionBots, mentionPeople, chatId: () => chatId.value || null });
const { tokens, mention, slash, skillRows, mentionRows, updateMention, insertSkill, insertMention, snapCaret, mirrorParts, withMarkers } = composerTokens;
const tokenColor = computed(() => soleBot.value?.color || undefined);

const mirror = ref(null);
function syncMirror() {
  if (mirror.value && input.value) mirror.value.scrollTop = input.value.scrollTop;
}

// A message waits for its files to finish going up: Send shows, but does nothing until they have.
const uploading = computed(() => attachments.value.some((file) => file.uploading));

function send() {
  if (!hasContent.value || uploading.value) return;
  // Sending always goes to the bottom, wherever the reader was.
  scrollToBottom();
  emit("send", {
    text: withMarkers(draft.value.trim()),
    quotes: [...quotes.value],
    attachments: attachments.value.map(({ name, size, type, text, path }) => ({ name, size, type, ...(text ? { text } : {}), path })),
    replyTo: replyTarget.value ? { id: replyTarget.value.id, text: replyTarget.value.text } : null
  });
  draft.value = "";
  tokens.value = [];
  attachments.value = [];
  quotes.value = [];
  replyTarget.value = null;
}

// Discuss (D-115): what's written becomes the question of a discussion card; the composer clears once it's there, if
// it's still that chat's: the person may have moved to another, whose unsent text stays.
function discuss() {
  const asking = chatId.value;
  emit("discuss", {
    question: withMarkers(draft.value.trim()),
    onDone: () => {
      if (chatId.value === asking) draft.value = "";
    }
  });
}
const { onComposerKeydown } = useComposerKeys({ draft, input, quotes, replyTarget, tokens: composerTokens, send });

function focusComposer() {
  input.value?.focus();
}

// Add from files: the place picker over every place the person can open (read as it opens), copying what's chosen into
// this chat and attaching it.
const { question: widerQuestion, asking: widerAsking, confirm: confirmWider, confirmLabel: widerConfirmLabel, transfer } = useFileTransfer({ report: (error, words) => emit("failure", error, words) });
const { places: filePlaces, more: morePlaces, searching: searchingPlaces, problem: placesProblem, load: loadPlaces, search: searchPlaces } = useFilePlaces({ chat: () => props.chat, chatBotId: () => null });
const addingFromFiles = ref(false);
// The places are read again each time the picker opens: until that read comes, the picker shows its loading state,
// never the places of the last time.
const readingPlaces = ref(false);
const pickerPlaces = computed(() => (readingPlaces.value ? null : filePlaces.value));
const { addFileList, addCopies, remove: removeFile, stopAll: stopUploads } = useComposerFiles({
  attachments,
  chat: () => props.chat,
  focusComposer,
  onFailure: (error) => emit("failure", error),
  transfer
});
// Files dragged in from the computer (D-114, 2026-12-07): over the open chat, its drop zone; dropped, attached by
// addFileList, as Attach files attaches them. A chat that can't be written in now shows the zone refusing them.
const { over: dropping, refused: dropRefused, enter: dropEnter, dragOver: dropOver, leave: dropLeave, drop: dropFiles } = useFileDrop({
  zone: () => panelBox.value,
  takes: () => (props.chat ? !blocked.value : null),
  drop: addFileList
});
const dropLine = computed(() => (dropRefused.value ? "You can't add files to this chat" : "Drop to add to this chat"));
// A file in the message box opens in the viewer sent files and Home files open in (D-114, 2026-12-07), from the chat's
// folder once it's up; until then its card waits. Another chat closes it.
const previewing = ref(null);
function previewAttachment(file) {
  if (!file.path) return;
  previewing.value = { name: file.name, path: file.path, size: file.size, type: file.type };
}
watch(chatId, () => {
  previewing.value = null;
});
// What another app shared into Mercbot (D-133): its words into the message box, its files attached.
async function addShared({ text = "", files = [] }) {
  if (text) draft.value = draft.value.trim() ? `${draft.value.trimEnd()}\n${text}` : text;
  await addFileList(files);
}
async function startAddFromFiles() {
  readingPlaces.value = true;
  addingFromFiles.value = true;
  await loadPlaces();
  readingPlaces.value = false;
  if (!placesProblem.value) return;
  addingFromFiles.value = false;
  emit("failure", new Error(placesProblem.value), placesProblem.value);
}
const addPicked = ({ files }) => addCopies(files, (filePlaces.value || []).find((item) => item.group === "here"));
// Take a photo (D-230), on a phone or tablet: the camera's view inside Mercbot, so the page never goes behind the
// phone's camera app, where Android may close it and the photo is lost. Attach files opens the device's chooser, which
// offers that camera app too: a page that starts again while it was open, or before a photo it gave was sent, says the
// photo didn't arrive (lostPhoto.js).
const touch = pageMatchesMedia("(pointer: coarse)");
const photographing = ref(false);
const photoLost = ref(lostAtStart());
const lostWords = computed(() => (photoLost.value ? lostNotice(photoLost.value, { touch }) : null));
// Inside a phone app the phone's own sources attach the files (JSKIT's uploads.nativeSource: its files picker, camera
// and document scanner, as the app installed them); on the web there are none, and the page's own chooser and camera stay.
const native = getNativeSource();
const hasSource = (source) => native.available && native.sources.includes(source);
async function fromPhone(source) {
  try {
    await addFileList(await native.pick(source, { multiple: source === "files" }));
  } catch (error) {
    emit("failure", error, error?.message || "That didn't work. Try again.");
  }
}
function chooseFiles() {
  if (hasSource("files")) return fromPhone("files");
  noteChoosing();
  fileInput.value.click();
  return undefined;
}
function filesChosen(event) {
  const chosen = [...(event.target.files || [])];
  event.target.value = "";
  choosingAnswered(chosen);
  return addFileList(chosen);
}
// The photo the chooser gave is sent, taken away or refused: nothing is waiting any more.
watch(() => attachments.value.length, (count) => {
  if (!count) choosingDone();
});
function takePhoto() {
  if (hasSource("camera")) return fromPhone("camera");
  photoLost.value = "";
  photographing.value = true;
  return undefined;
}

// The message replied to, as the box shows it: its mentions as the names kept on it (D-114).
function startReply(message) {
  const { text, heading, mentions, skills, mentionedPeople } = message.body;
  replyTarget.value = { id: message.id, text: namedText(text || heading || "", mentions, skills, mentionedPeople) };
  focusComposer();
}
const stopReplying = () => { replyTarget.value = null; };
// A quote's cross takes that quote alone away.
const removeQuote = (index) => { quotes.value = quotes.value.filter((_, at) => at !== index); };

const { findQuery, findTotal, findPosition, stepFind, onFindKeydown } = useFindInChat({
  column,
  scroller,
  findInput,
  open: computed(() => props.findOpen),
  messageCount: () => props.messages.length,
  oldestLoaded: () => props.messages.find((message) => /^\d+$/u.test(String(message.id)))?.id ?? null,
  older: { matches: (text) => props.findOlder(text), bringDown: (messageId) => props.loadThrough(messageId) },
  close: () => emit("close-find")
});
// A voice conversation is with one bot: a direct chat's.
const { micError, dictating, calling, canCall, dictationPress, dictationRelease, toggleDictation, startCall, callFailed, callEnded } = useDictation({
  draft,
  chatId: () => chatId.value || null,
  botId: () => directBot.value?.id ?? null,
  focusComposer,
  voiceEnded: (call) => emit("voice-ended", call)
});

const { selectionPill, addSelection } = useSelectionPill({ column, scroller, quotes, focusComposer });

onMounted(() => {
  scrollToBottom("auto");
  updateScrollState();
  measureLines();
});

onBeforeUnmount(() => clearTimeout(toastTimer));

// Amazing mode's menu (D-322) invites and leaves as this header would, the leaving asked first the same way.
function askLeave() {
  leaving.value = true;
}
defineExpose({
  focusComposer, addSelection, startReply, toggleDictation, dictationPress, dictationRelease, showToast, showMessage, addShared,
  inviteLabel, canLeave, askLeave
});
</script>

<template>
  <main ref="panelBox" class="mb-chat" :aria-label="chat ? title : 'Chat'" @dragenter="dropEnter" @dragover="dropOver" @dragleave="dropLeave" @drop="dropFiles">
    <!-- A phone's chat header (plan 4.6): the drawer, the chat's name and who's in it, and its details. -->
    <header v-if="phone && chat && !page && !bare" class="mb-chat__phone-head">
      <span class="mb-chat__menu">
        <MercbotIconButton icon="$menu" :label="menuLabel" tone="surface" @click="emit('menu')" />
        <span v-if="otherNews || invited" class="mb-chat__menu-dot" aria-hidden="true" />
      </span>
      <button type="button" class="mb-chat__phone-title" :aria-label="`${title} details`" @click="emit('open-details')">
        <span class="mb-chat__phone-name">{{ title }}</span>
        <span class="mb-chat__phone-sub">{{ chatSubtitle(chat, me) }}</span>
      </button>
      <MercbotPill v-if="inviteLabel" class="mb-chat__invite" @click="emit('invite')">
        <v-icon icon="$personAdd" size="16" /> <span>{{ inviteLabel }}</span>
      </MercbotPill>
      <MercbotIconButton v-else-if="canContinue" icon="$forkRight" label="Continue with others…" tone="surface" @click="emit('continue-with-others')" />
      <MercbotIconButton icon="$info" label="Chat details" tone="surface" @click="emit('open-details')" />
      <MercbotPill v-if="canLeave" class="mb-chat__leave" @click="leaving = true">
        <v-icon icon="$logout" size="16" /> <span>Leave</span>
      </MercbotPill>
    </header>

    <!-- The chats and members still on their way: the chat's shape, its header, a few messages and the composer. -->
    <div v-if="!chat && loading" class="mb-chat__loading" aria-busy="true" aria-label="Loading your chats">
      <div class="mb-chat__loading-column" :style="columnStyle">
        <v-skeleton-loader type="chip" class="mb-chat__loading-head" />
        <v-skeleton-loader v-for="index in 3" :key="index" type="list-item-avatar-two-line" class="mb-chat__loading-message" />
      </div>
      <div class="mb-chat__loading-composer" :style="columnStyle" />
    </div>

    <!-- With no chat open: where to start (D4); with chats, none of them open, opening one. -->
    <div v-else-if="!chat" class="mb-chat__start" :style="columnStyle">
      <template v-if="hasChats">
        <h2 class="mb-chat__start-title">No chat open</h2>
        <p class="mb-chat__start-text">Open a chat in the sidebar, start a room in {{ homeName }}, or open a person or a bot to talk with them.</p>
      </template>
      <template v-else>
        <h2 class="mb-chat__start-title">No chats yet</h2>
        <p class="mb-chat__start-text">Start a room in {{ homeName }}, or open a person or a bot in the sidebar to talk with them.</p>
      </template>
      <div class="mb-chat__start-actions">
        <MercbotPill tone="dark" @click="emit('new-chat')"><v-icon icon="$chat" size="16" /> New room</MercbotPill>
        <v-btn variant="text" prepend-icon="$smartToy" @click="emit('new-bot')">Add bots</v-btn>
      </div>
    </div>

    <!-- An open page covers the chat, which stays where it was underneath (D-74). -->
    <div
      v-else
      ref="scroller"
      class="mb-chat__scroller"
      :class="{ 'mb-chat__scroller--covered': page, 'mb-chat__scroller--headed': phone && chat && !bare }"
      :style="{ '--mb-chat-dock': `${dockHeight}px` }"
      @scroll.passive="onScroll"
    >
      <div ref="column" class="mb-chat__column" :style="{ ...columnStyle, paddingBottom: `calc(${dockHeight + 40}px + var(--mb-bubbles-row, 0px))` }">
        <MercbotTimeline
          :chat="chat"
          :home-name="homeName"
          :messages="messages"
          :status="status"
          :status-mood="statusMood"
          :unread-after="unreadAfter"
          :status-bots="statusBots"
          :status-steps="statusSteps"
          :stoppable="stoppable"
          :me="me"
          :people="people"
          :bots="teamBots"
          :manages="manages"
          @choose="emit('choose', $event)"
          @say="emit('send', { text: $event, quotes: [], attachments: [], replyTo: null })"
          @answer="emit('answer', $event)"
          @focus-composer="focusComposer"
          @open-skill="emit('open-skill', $event)"
          @cancel-request="(requestId, onFail) => emit('cancel-request', requestId, onFail)"
          @stop-work="emit('stop-work')"
          @take-over="emit('take-over', $event)"
          @use-computer="emit('use-computer', $event)"
          @open-computer="emit('open-computer', $event)"
          @secure-form="emit('secure-form', $event)"
          @settle-draft="emit('settle-draft', $event)"
          @manage-rules="emit('manage-rules')"
          @settle-handover="emit('settle-handover', $event)"
          @connect="emit('connect', $event)"
          @decline-connect="emit('decline-connect', $event)"
          @react="emit('react', $event)"
          @reply="startReply"
          @copy="emit('copy', $event)"
          @copy-image="emit('copy-image', $event)"
          @retry="emit('retry', $event)"
          @open-page="emit('open-page', $event)"
          @open-direct="emit('open-direct', $event)"
          @open-chat="emit('open-chat', $event)"
        />
        <!-- Amazing mode's cards, after the conversation (chatCardHost.js): every form shows here as a card. -->
        <div :ref="cardPlace" class="mb-chat__cards" />
      </div>
    </div>

    <MercbotPageView
      v-if="page"
      :key="`${page.chatId || ''}:${page.botId}:${page.path}`"
      :bot-id="page.botId"
      :path="page.path"
      :title="page.title"
      :chat-id="page.chatId"
      :home-name="homeName"
      :stamp="page.stamp"
      :bot-name="page.botName"
      :me="me"
      :bottom="dockHeight"
      @close="emit('close-page')"
      @toast="showToast"
      @failure="emit('failure', $event)"
    />

    <div v-if="!page && writing" class="mb-chat__fade" aria-hidden="true" />
    <div v-if="!page && writing" class="mb-chat__fade mb-chat__fade--bottom" aria-hidden="true" />

    <!-- The chat's header (plan 4.4): who's in it, Public or Private, a room's Invite, and its details. -->
    <div v-if="chat && !page && !phone && !bare" class="mb-chat__head">
      <button type="button" class="mb-chip" :aria-label="`${title} details`" @click="emit('open-details')">
        <MercbotChatAvatar :chat="chat" :me="me" :size="22" still />
        <span class="mb-chip__text">
          <span class="mb-chip__name">{{ title }}</span>
          <span class="mb-chip__tag">
            <v-icon :icon="kindIcon(chat)" size="11" />
            <template v-if="directLine(chat)">{{ directLine(chat) }}</template>
            <template v-else>{{ kindLabel(chat) }} · {{ chatSubtitle(chat, me).split(" · ")[0] }}</template>
          </span>
        </span>
        <v-icon icon="$info" size="16" class="mb-chip__info" />
      </button>
      <MercbotPill v-if="inviteLabel" class="mb-chat__invite" @click="emit('invite')">
        <v-icon icon="$personAdd" size="16" /> <span>{{ inviteLabel }}</span>
      </MercbotPill>
      <MercbotIconButton v-else-if="canContinue" icon="$forkRight" label="Continue with others…" tone="surface" @click="emit('continue-with-others')" />
      <MercbotPill v-if="canLeave" class="mb-chat__leave" @click="leaving = true">
        <v-icon icon="$logout" size="16" /> <span>Leave room</span>
      </MercbotPill>
    </div>
    <MercbotConfirmDialog
      :model-value="leaving"
      :title="leaveQuestion?.title || ''"
      :text="leaveQuestion?.text || ''"
      :confirm-label="leaveQuestion?.confirmLabel"
      :danger="Boolean(leaveQuestion?.danger)"
      @update:model-value="leaving = $event"
      @confirm="confirmLeave"
    />

    <!-- In amazing mode a call stays in sight over the stage too (MercbotStage.vue): it's over the chat, not in it. -->
    <MercbotCallBar
      v-if="calling && directBot"
      :class="{ 'mb-chat__call--over': bare }"
      :bot="directBot"
      :messages="messages"
      @say="emit('send', { text: $event, quotes: [], attachments: [], replyTo: null })"
      @failed="callFailed"
      @ended="callEnded"
    />

    <div v-if="micError" class="mb-mic-error" role="alert">
      <v-icon icon="$errorFilled" size="22" class="mb-mic-error__icon" />
      <div class="mb-mic-error__text">
        <p class="mb-mic-error__title">Mercbot can't hear you: {{ micError }}</p>
        <p class="mb-mic-error__hint">Make sure a mic is plugged in and that this site is allowed to use it.</p>
        <MercbotPill @click="micError = null">Dismiss</MercbotPill>
      </div>
    </div>

    <div
      v-if="selectionPill"
      class="mb-selection-pill"
      :style="{ top: `${selectionPill.top}px`, left: `${selectionPill.left}px` }"
    >
      <button type="button" @mousedown.prevent @click="addSelection">
        Add to chat <kbd>Ctrl L</kbd>
      </button>
    </div>

    <div v-if="findOpen" class="mb-find" role="search">
      <v-text-field
        ref="findInput"
        v-model="findQuery"
        class="mb-find__input"
        type="search"
        aria-label="Find in chat"
        placeholder="Find in chat"
        @keydown="onFindKeydown"
        prepend-inner-icon="$search" variant="outlined" density="compact" hide-details
      />
      <span class="mb-find__count" aria-live="polite">
        {{ findTotal ? `${findPosition + 1}/${findTotal}` : findQuery ? "0/0" : "" }}
      </span>
      <span class="mb-find__divider" />
      <MercbotIconButton icon="$collapse" label="Previous match" tone="bare" size="x-small" density="compact" :disabled="!findTotal" @click="stepFind(-1)" />
      <MercbotIconButton icon="$expand" label="Next match" tone="bare" size="x-small" density="compact" :disabled="!findTotal" @click="stepFind(1)" />
      <MercbotIconButton icon="$close" label="Close find" tone="bare" size="x-small" density="compact" @click="emit('close-find')" />
    </div>

    <Transition name="mb-toast">
      <div v-if="toast" class="mb-toast" :class="{ 'mb-toast--error': toastTone === 'error' }" :role="toastTone === 'error' ? 'alert' : 'status'">
        <v-icon :icon="toastTone === 'error' ? '$errorFilled' : '$checkCircleFilled'" size="16" class="mb-toast__icon" />
        <span class="mb-toast__text">{{ toast }}</span>
        <button type="button" class="mb-toast__close" aria-label="Dismiss" @click="toast = ''">
          <v-icon icon="$close" size="14" />
        </button>
      </div>
    </Transition>

    <div ref="dock" class="mb-chat__dock" :style="columnStyle">
      <!-- Scrolled up, a reply that arrives leaves the view where it is and shows in a pill instead. -->
      <div v-if="awayFromBottom && unseen && !page" class="mb-chat__to-bottom mb-new-pill" role="status">
        <button type="button" class="mb-new-pill__jump" @click="scrollToBottom('auto')">
          <v-icon icon="$arrowdown" size="16" />
          {{ unseen === 1 ? "1 new message" : `${unseen} new messages` }}
        </button>
        <button type="button" class="mb-new-pill__close" aria-label="Dismiss new messages" @click="unseen = 0">
          <v-icon icon="$close" size="14" />
        </button>
      </div>
      <div v-else-if="awayFromBottom && !page" class="mb-chat__to-bottom">
        <MercbotIconButton
          icon="$arrowdown"
          label="Scroll to the latest message"
          size="small"
          tone="surface"
          class="mb-chat__to-bottom-button"
          @click="scrollToBottom()"
        />
      </div>

      <Transition name="mb-typing">
        <div v-if="typingText" class="mb-chat__typing" role="status"><MercbotTypingDots />{{ typingText }}</div>
      </Transition>
      <slot name="notice" />
      <!-- A photo lost while the phone's camera app was in front, or before it was sent (D-230): said once, with the way
           that keeps Mercbot open. -->
      <div v-if="lostWords && writing" class="mb-public-notice" role="status">
        <v-icon icon="$photoCameraFilled" size="18" class="mb-public-notice__icon" />
        <p class="mb-public-notice__text"><strong>{{ lostWords.title }}</strong> {{ lostWords.text }}</p>
        <button v-if="touch" type="button" class="mb-public-notice__dismiss" @click="takePhoto">Take a photo</button>
        <button type="button" class="mb-public-notice__dismiss" @click="photoLost = ''">Got it</button>
      </div>
      <!-- What public means, the first time (plan 8). -->
      <div v-if="notice" class="mb-public-notice" role="note">
        <v-icon icon="$language" size="18" class="mb-public-notice__icon" />
        <p class="mb-public-notice__text"><strong>{{ notice.title }}.</strong> {{ notice.text }}</p>
        <button type="button" class="mb-public-notice__dismiss" @click="shellPreferences.publicNoticeSeen = true">Got it</button>
      </div>
      <!-- Routines waiting with no bot to run them (D-197), until one joins. -->
      <div v-if="waitingRoutines" class="mb-public-notice mb-waiting-routines" role="status">
        <v-icon icon="$schedule" size="18" class="mb-public-notice__icon" />
        <p class="mb-public-notice__text">{{ waitingRoutines }}</p>
      </div>
      <!-- A chat that can't be written in now says why where the composer was. -->
      <div v-if="blocked === 'archived'" class="mb-chat-banner" role="status">
        <v-icon icon="$archive" size="18" />
        <span class="mb-chat-banner__text">This chat is archived, so it's read-only.</span>
        <button v-if="may.unarchive" type="button" class="mb-chat-banner__action" @click="emit('unarchive-chat')">Unarchive</button>
      </div>
      <!-- A direct chat with an archived bot is read-only until it's back (D-108). -->
      <MercbotArchivedBotBanner
        v-else-if="blocked === 'bot-archived'"
        :bot="archivedBot"
        :home-name="homeName"
        @unarchive="emit('unarchive-bot', archivedBot.id)"
      />
      <!-- The message box: its field, its buttons and the files and quotes going with it, one group a screen reader names. -->
      <div
        v-else-if="writing"
        ref="composerBox"
        class="mb-composer"
        data-tour="composer"
        role="group"
        aria-label="Message box"
        :class="{ 'mb-composer--focused': composerFocused, 'mb-composer--stacked': stacked }"
      >
        <!-- The message being replied to, a group named Replying to, with its Stop replying. -->
        <div v-if="replyTarget" class="mb-composer__reply" role="group" aria-label="Replying to">
          <span class="mb-composer__reply-text">{{ replyTarget.text }}</span>
          <button type="button" class="mb-composer__remove" aria-label="Stop replying" @click="stopReplying">
            <v-icon icon="$close" size="14" />
          </button>
        </div>
        <div v-if="attachments.length" class="mb-composer__files">
          <div v-for="file in attachments" :key="file.id" class="mb-file-card" :class="{ 'mb-file-card--uploading': file.uploading }">
            <!-- The card opens the file to look at once it's up; an image shows its thumbnail, made on this device. -->
            <button
              type="button"
              class="mb-file-card__open"
              :aria-label="`Preview ${file.name}`"
              :aria-disabled="file.path ? undefined : 'true'"
              @click="previewAttachment(file)"
            >
              <img v-if="file.thumb" class="mb-file-card__thumb" :src="file.thumb" alt="">
              <span v-else class="mb-file-card__icon"><v-icon :icon="fileKind(file.name).icon" size="18" /></span>
              <span class="mb-file-card__text">
                <span class="mb-file-card__name">{{ file.name }}</span>
                <span class="mb-file-card__size">{{ file.uploading ? `Uploading ${file.progress}% · ${formatSize(file.size)}` : formatSize(file.size) }}</span>
              </span>
            </button>
            <button
              type="button"
              class="mb-file-card__remove"
              :aria-label="file.uploading ? `Stop uploading ${file.name}` : `Remove ${file.name}`"
              @click="removeFile(file.id)"
            >
              <v-icon icon="$close" size="14" />
            </button>
            <v-progress-linear
              v-if="file.uploading"
              absolute
              location="bottom"
              :model-value="file.progress"
              color="primary"
              height="3"
              :aria-label="`Uploading ${file.name}`"
            />
          </div>
        </div>
        <div v-if="quotes.length" class="mb-composer__quotes">
          <span v-for="(quote, index) in quotes" :key="index" class="mb-quote-token">
            <v-icon icon="$formatQuote" size="14" />
            <span class="mb-quote-token__text">“{{ quote }}”</span>
            <button type="button" class="mb-composer__remove" aria-label="Remove quote" @click="removeQuote(index)">
              <v-icon icon="$close" size="12" />
            </button>
          </span>
        </div>

        <div ref="composerRow" class="mb-composer__main">
          <MercbotMenu location="top start" :offset="8">
            <template #activator="{ props: plusProps }">
              <MercbotIconButton
                v-bind="plusProps"
                icon="$add"
                label="Add files and more"
                tone="secondary"
                size="small"
                tooltip-location="top"
                class="mb-composer__plus"
              />
            </template>
            <template #default="{ menu }">
              <v-list v-bind="menu" density="compact" class="py-1" width="200">
                <v-list-item role="menuitem" min-height="32" class="px-3" @click="chooseFiles">
                  <template #prepend><v-icon icon="$attachFile" size="16" /></template>
                  <span class="mb-composer__menu-text">Attach files</span>
                </v-list-item>
                <v-list-item v-if="touch || hasSource('camera')" role="menuitem" min-height="32" class="px-3" @click="takePhoto">
                  <template #prepend><v-icon icon="$photoCameraFilled" size="16" /></template>
                  <span class="mb-composer__menu-text">Take a photo</span>
                </v-list-item>
                <v-list-item v-if="hasSource('scan')" role="menuitem" min-height="32" class="px-3" @click="fromPhone('scan')">
                  <template #prepend><v-icon icon="$article" size="16" /></template>
                  <span class="mb-composer__menu-text">Scan a document</span>
                </v-list-item>
                <!-- Files already in Mercbot, from any place the person can open, copied into this chat. -->
                <v-list-item role="menuitem" min-height="32" class="px-3" @click="startAddFromFiles">
                  <template #prepend><v-icon icon="$folder" size="16" /></template>
                  <span class="mb-composer__menu-text">Add from files…</span>
                </v-list-item>
                <!-- Teaching is for one bot: a chat with one. -->
                <v-list-item v-if="soleBot" role="menuitem" min-height="32" class="px-3" @click="emit('teach', { botId: String(soleBot.botId) })">
                  <template #prepend><v-icon icon="$radioOn" size="16" color="error" /></template>
                  <span class="mb-composer__menu-text">Teach {{ soleBot.name }} a task</span>
                </v-list-item>
                <!-- Discuss (D-115): in a chat with two or more bots, what's written becomes the question they talk over. -->
                <v-list-item v-if="liveBots >= 2" role="menuitem" min-height="32" class="px-3" @click="discuss">
                  <template #prepend><v-icon icon="$sms" size="16" /></template>
                  <span class="mb-composer__menu-text">Discuss with the bots</span>
                </v-list-item>
              </v-list>
            </template>
          </MercbotMenu>
          <!-- eslint-disable-next-line vue/no-restricted-syntax -- a file picker: the browser's own chooser, opened by the composer's + button -->
          <input ref="fileInput" type="file" multiple hidden @change="filesChosen" @cancel="choosingDone">
          <MercbotCameraDialog v-model="photographing" @photo="addFileList([$event])" />
          <MercbotPlacePicker v-model="addingFromFiles" mode="add" :places="pickerPlaces" :more="morePlaces || Boolean(searchingPlaces)" :exclude="`chat:${chat.id}`" @choose="addPicked" @search="searchPlaces" />
          <MercbotConfirmDialog
            v-model="widerAsking"
            title="Let more people see it?"
            :text="widerQuestion"
            :confirm-label="widerConfirmLabel"
            :danger="false"
            @confirm="confirmWider"
          />
          <div class="mb-composer__field">
            <div v-if="tokens.length" ref="mirror" class="mb-composer__mirror" :style="{ height: inputHeight }" aria-hidden="true">
              <template v-for="(part, index) in mirrorParts" :key="index">
                <span v-if="part.token?.kind === 'skill'" class="mb-mention mb-skill-token" :style="{ color: tokenColor, '--mb-token-tint': tokenColor }">/{{ part.token.label }}</span>
                <span v-else-if="part.token" class="mb-mention" :class="{ 'mb-mention--plain': !part.token.bot }" :style="{ color: part.token.bot?.color }">
                  <span class="mb-mention__at">@<span class="mb-mention__avatar">
                    <MercbotAvatar v-if="part.token.bot" :bot="part.token.bot" :size="14" still />
                    <v-icon v-else :icon="part.token.kind === 'everyone' ? '$groupFilled' : part.token.kind === 'person' ? '$person' : '$alternateEmail'" size="12" />
                  </span></span>{{ part.token.label }}
                </span>
                <template v-else>{{ part.text }}</template>
              </template>
            </div>
            <!-- eslint-disable-next-line vue/no-restricted-syntax -- the chat's composer: its own grown box, drawn over a mirror that highlights mentions (docs/ui-style.md, Composer) -->
            <textarea
              ref="input"
              v-model="draft"
              class="mb-composer__input"
              :class="{ 'mb-composer__input--masked': tokens.length }"
              :style="{ height: inputHeight }"
              rows="1"
              :spellcheck="shellPreferences.spellcheck"
              :aria-label="`Message ${title}`"
              :placeholder="composerPlaceholder"
              @keydown="onComposerKeydown"
              @input="updateMention"
              @click="snapCaret(); updateMention()"
              @keyup="snapCaret()"
              @scroll="syncMirror"
              @focus="composerFocused = true"
              @blur="composerFocused = false; mention = null; slash = null"
            />
            <ul v-if="slash && skillRows.length" class="mb-mention-menu" role="listbox" aria-label="Skills">
              <li
                v-for="(row, index) in skillRows"
                :key="row.id"
                class="mb-mention-menu__row"
                :class="{ 'mb-mention-menu__row--active': index === slash.active }"
                role="option"
                :aria-selected="index === slash.active"
                @mouseenter="slash = { ...slash, active: index }"
                @mousedown.prevent="insertSkill(row)"
              >
                <span class="mb-mention-menu__glyph"><v-icon icon="$menuBook" size="12" /></span>
                <span class="mb-mention-menu__name mb-skill-menu__name">{{ row.name }}</span>
                <span class="mb-skill-menu__description">{{ row.description }}</span>
              </li>
            </ul>
            <ul v-if="mention && mentionRows.length" class="mb-mention-menu" role="listbox" aria-label="Mention">
              <li
                v-for="(row, index) in mentionRows"
                :key="row.key"
                class="mb-mention-menu__row"
                :class="{ 'mb-mention-menu__row--active': index === mention.active }"
                role="option"
                :aria-selected="index === mention.active"
                @mouseenter="mention = { ...mention, active: index }"
                @mousedown.prevent="insertMention(row)"
              >
                <MercbotAvatar v-if="row.bot" :bot="row.bot" :size="18" still />
                <span v-else-if="row.kind === 'person'" class="mb-mention-menu__glyph mb-mention-menu__initials">{{ initialsOf(row.label) }}</span>
                <span v-else class="mb-mention-menu__glyph"><v-icon :icon="row.kind === 'everyone' ? '$groupFilled' : row.kind === 'skill' ? '$menuBook' : '$extension'" size="12" /></span>
                <span class="mb-mention-menu__name">{{ row.label }}</span>
                <span v-if="row.status" class="mb-mention-menu__status">{{ row.status }}</span>
                <span class="mb-mention-menu__type">{{ row.type === "everyone" ? "bot" : row.type }}</span>
              </li>
            </ul>
          </div>
          <!-- eslint-disable-next-line vue/no-restricted-syntax -- the composer's hidden measuring copy, which sizes the composer -->
          <textarea ref="measure" class="mb-composer__measure" rows="1" tabindex="-1" aria-hidden="true" />
          <span class="mb-composer__spacer" />
          <!-- The globe or the lock (plan 8): what this chat's kind means, on hover or focus. -->
          <MercbotTooltip v-if="chat" :text="kindMeaning(chat, homeName)" location="top">
            <template #default="{ props: tooltipProps }">
              <span v-bind="tooltipProps" class="mb-composer__kind" tabindex="0" :aria-label="`${kindLabel(chat)}: ${kindMeaning(chat, homeName)}`">
                <v-icon :icon="kindIcon(chat)" size="16" />
              </span>
            </template>
          </MercbotTooltip>
          <!-- The mic's pulse while it listens is a ring of its own behind it (MercbotChatPanel.css). -->
          <span class="mb-composer__pulse" :class="{ 'mb-composer__pulse--on': dictating }">
            <MercbotIconButton
              icon="$mic"
              :label="dictating ? 'Stop dictating' : 'Dictate'"
              tooltip="Click to dictate, or hold to talk"
              :tooltip-keys="['Ctrl', 'D']"
              :tone="filledMic ? 'primary' : 'secondary'"
              size="small"
              tooltip-location="top"
              :aria-pressed="dictating"
              class="mb-composer__mic"
              :class="{ 'mb-composer__mic--listening': dictating }"
              @pointerdown="dictationPress"
              @pointerup="dictationRelease"
              @keydown.enter.prevent="toggleDictation"
              @keydown.space.prevent="toggleDictation"
            />
          </span>
          <MercbotIconButton
            v-if="hasContent"
            icon="$arrowup"
            :label="uploading ? 'Send once the files are up' : 'Send message'"
            tone="primary"
            size="small"
            tooltip-location="top"
            :disabled="uploading"
            @click="send"
          />
          <MercbotIconButton
            v-else-if="canCall"
            icon="$graphicEq"
            label="Start a voice conversation"
            tooltip="Start a voice conversation"
            tone="primary"
            size="small"
            tooltip-location="top"
            @click="startCall"
          />
        </div>
      </div>
    </div>

    <!-- Files dragged over the chat (D-114): one zone over all of it, which takes the drag, so its children never make
         it flicker. It comes into a live region kept in the page, so a screen reader says its line, once, as it shows. -->
    <div class="mb-chat__drop-live" aria-live="polite">
      <Transition name="mb-drop">
        <div v-if="dropping" class="mb-drop" :class="{ 'mb-drop--refused': dropRefused }">
          <div class="mb-drop__frame">
            <v-icon :icon="dropRefused ? '$errorFilled' : '$uploadArrow'" size="32" />
            <p class="mb-drop__text">{{ dropLine }}</p>
          </div>
        </div>
      </Transition>
    </div>
    <MercbotFileViewer
      v-if="previewing && chat"
      :chat-id="String(chat.id)"
      :file="previewing"
      @close="previewing = null"
      @opened="previewing = null; emit('use-computer', {})"
    />
  </main>
</template>

<style scoped src="./MercbotChatPanel.css"></style>
