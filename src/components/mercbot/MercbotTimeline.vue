<script>
// Each bot reply's HTML, kept while its message is (speed pass): the chats' store replaces a message that changes and
// never edits one, so a message's text and mentions stay as they are for as long as it lives, and its Markdown is read
// once however often the timeline is drawn again (each step of its bots' work, each message that arrives, the chat
// opened again). Its mention chips take the theme's tone: drawn in the other theme, it's read again.
const richHtml = new WeakMap();
</script>

<script setup>
import { computed, defineAsyncComponent, inject, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { useTheme } from "vuetify";
import MercbotAvatar from "./MercbotAvatar.vue";
import { TIMELINE_WHOLE_KEY, useTimelineWindow } from "./timelineWindow.js";
import MercbotPluginLogo from "./MercbotPluginLogo.vue";
import MercbotHandoverCard from "./MercbotHandoverCard.vue";
import MercbotAskCard from "./MercbotAskCard.vue";
import MercbotRequestCard from "./MercbotRequestCard.vue";
import MercbotDiscussionCard from "./MercbotDiscussionCard.vue";
import MercbotTodoCard from "./MercbotTodoCard.vue";
import MercbotPageCard from "./MercbotPageCard.vue";
import MercbotViewCard from "@/components/apps/MercbotViewCard.vue";
import MercbotVoiceMemo from "./MercbotVoiceMemo.vue";
import MercbotDraftCard from "./MercbotDraftCard.vue";
import MercbotAppDraftCard from "../apps/MercbotAppDraftCard.vue";
import MercbotFieldRemovalCard from "../apps/MercbotFieldRemovalCard.vue";
import MercbotSecureForm from "./MercbotSecureForm.vue";
import MercbotVaultCard from "./MercbotVaultCard.vue";
import MercbotGithubRepoPick from "./MercbotGithubRepoPick.vue";
import MercbotRoomProposal from "./MercbotRoomProposal.vue";
import MercbotLightbox from "./MercbotLightbox.vue";
import MercbotContextMenu from "./MercbotContextMenu.vue";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotStatusLine from "./MercbotStatusLine.vue";
import MercbotWorkingScreen from "./MercbotWorkingScreen.vue";
import MercbotTinyCloud from "./MercbotTinyCloud.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotConnectLine from "./MercbotConnectLine.vue";
import MercbotLineChips from "./MercbotLineChips.vue";
import MercbotHireCard from "./MercbotHireCard.vue";
import MercbotChangeText from "./MercbotChangeText.vue";
import { CONNECT_LINE_KEY, NO_CONNECT_LINE } from "./connectLine.js";
import { CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST } from "./chatCardHost.js";
import extensions from "./extensions.js";
import { ONBOARDING_BLACK, PAPER } from "@/theme/palettes.js";
import { choiceColor, isBlack, mixColor, onChoiceColor } from "./accent.js";
import { botFace } from "./chatView.js";
import { withAsleepNotes } from "./asleepNote.js";
import { liveHandovers } from "./liveScreens.js";
import { authorOf, hasSeveral, isLabelled, mayReact, myReaction, reactionsOf, sideOf } from "./messageAuthors.js";
import { mentionParts, namedText } from "./mentions.js";
import { screenshotUrl } from "./computerApi.js";
import { fileKind, fileUrl, formatSize } from "./filesApi.js";
import { pageNamed, renderRichText } from "./richText.js";
import { tinyCloudMarkup } from "./tinyCloud.js";
import { closestElement, pageMatchesMedia } from "@/browser.js";
import { MENU_REACTIONS, MORE_REACTIONS, QUICK_REACTIONS, messageMenuItems, pictureMenuItems, plainText, referenceOf, savePictureAsFile } from "./messageMenus.js";
import { useTouchGestures } from "./useTouchGestures.js";
import { addedItems } from "./addedActions.js";
import { useBlocks } from "./useBlocks.js";

// A file or a view open on its own loads as it first opens, not with the page (Speed pass).
const MercbotFileViewer = defineAsyncComponent(() => import("./MercbotFileViewer.vue"));
const MercbotViewViewer = defineAsyncComponent(() => import("@/components/apps/MercbotViewViewer.vue"));

// A chat's timeline (D-112): its messages, the status line while its bots work, and each message's hover actions.
const props = defineProps({
  // The open chat (its row): its people and bots name who wrote what, and every file, page, screenshot and voice
  // address names it.
  chat: { type: Object, required: true },
  // The home's name: a secure form saves a login to its vault.
  homeName: { type: String, default: "" },
  messages: { type: Array, required: true },
  status: { type: String, default: "" },
  statusMood: { type: String, default: "working" },
  unreadAfter: { type: String, default: null },
  // The faces of the bots working now, from the shell.
  statusBots: { type: Array, default: () => [] },
  // Each working bot's step, by its face's id ("" until it names one).
  statusSteps: { type: Object, default: () => ({}) },
  // Whether a bot working now works for the person, whose Stop on the status line ends it (D-172).
  stoppable: { type: Boolean, default: false },
  // The signed-in person's id: their own messages are on the right.
  me: { type: String, default: "" },
  // The home's people and bots (null while they load), which name an author no longer in the chat.
  people: { type: Array, default: null },
  bots: { type: Array, default: null },
  // Whether the person manages the home: they may stop any discussion in it (D-115).
  manages: { type: Boolean, default: false }
});

// The cards a copy built on Mercbot adds, by the kind of message each shows (extensions.js).
const addedCards = new Map(extensions.messageCards.map((card) => [card.kind, card.component]));

// Who wrote each message (messageAuthors.js). In a chat of several, each run of one author's bubbles has their name
// above the first and their face (a bot's) or initials (a person's) beside the last; mentions show as the bot's face
// and name in its colour. A direct chat looks as a chat with one bot always has.
const theme = useTheme();
const several = computed(() => hasSeveral(props.chat));
const authors = computed(() => new Map(props.messages.map((message) => [message.id, authorOf(message, props)])));
const authorFor = (message) => authors.value.get(message?.id) ?? null;
const sideFor = (message) => sideOf(authorFor(message));
const keyFor = (message) => authorFor(message)?.key ?? "system";
const speakerOf = (message) => (message?.kind === "text" && isLabelled(authorFor(message), several.value) ? authorFor(message) : null);
const sameSpeaker = (a, b) => Boolean(speakerOf(a) && speakerOf(b) && speakerOf(a).key === speakerOf(b).key);
const runStart = (index) => Boolean(speakerOf(items.value[index])) && !sameSpeaker(items.value[index - 1], items.value[index]);
const runEnd = (index) => Boolean(speakerOf(items.value[index])) && !sameSpeaker(items.value[index], items.value[index + 1]);
// The bot a message came from, whose folder its files and pages are in; null for a person's.
const botOf = (message) => (message.authorBotId == null ? null : String(message.authorBotId));

function labelColor(color) {
  const dark = theme.current.value.dark;
  if (isBlack(color)) return "rgb(var(--v-theme-on-surface))";
  return mixColor(color, dark ? "white" : "black", dark ? 0.25 : 0.18);
}

const tokenTint = (color) => (isBlack(color) ? "inherit" : mixColor(color, "white", 0.45));
const escapeHtml = (text) => String(text).replace(/[&<>"']/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

// Mentions become chips in the reply's text only: a marker inside markup (a link's title) stays as written there, so a
// reply never puts attributes or elements of its own into its markup. markdown-it escapes every "<" and ">" in text and
// in attributes alike, so each "<…>" in its HTML is one of its tags.
function richWithMentions(message) {
  const dark = theme.current.value.dark;
  const kept = richHtml.get(message);
  if (kept?.dark === dark) return kept.html;
  const rendered = renderRichText(message.body.text);
  const html = rendered.includes("&lt;@")
    ? rendered.replace(/(<[^>]*>)|([^<]+)/gu, (_match, tag, text) => tag ?? withMentionChips(text, message.body.mentions || []))
    : rendered;
  richHtml.set(message, { dark, html });
  return html;
}

function withMentionChips(text, mentions) {
  return text
    .replace(/&lt;@everyone&gt;/gu, '<span class="mb-mention-chip">everyone</span>')
    .replace(/&lt;@app:([\w-]+)&gt;/gu, (_match, id) => `<span class="mb-mention-chip">@${escapeHtml(id)}</span>`)
    .replace(/&lt;@bot:(\d+)&gt;/gu, (_match, id) => {
      const bot = mentions.find((entry) => entry.id === id);
      if (!bot) return "@someone";
      const color = labelColor(bot.color);
      // The bot as a tiny cloud with big manga eyes in its colour (D-229).
      const scheme = theme.current.value;
      const face = tinyCloudMarkup({ color: isBlack(bot.color) ? (scheme.dark ? scheme.colors["inverse-surface"] : ONBOARDING_BLACK) : bot.color, size: 14 });
      return `<span class="mb-mention-chip" style="color:${escapeHtml(color)}">${face}${escapeHtml(bot.name)}</span>`;
    });
}
// The "seen" mark (👀) a bot or a person puts on a message is a tiny cloud with big manga eyes (D-229), never the eyes
// emoji on the round reaction pill: in the colour of the first bot that chose it, else Mercbot's own orange.
const SEEN = "👀";
function seenMark(message) {
  const botKey = Object.entries(message.body?.reactions || {}).find(([who, emoji]) => emoji === SEEN && who.startsWith("bot:"))?.[0];
  if (!botKey) return { label: "Seen" };
  const { bot, name } = authorOf({ authorBotId: botKey.slice("bot:".length), role: "bot" }, props);
  return { color: bot.color || undefined, label: `Seen by ${name}` };
}

// What a screen reader says of a message's reactions: each emoji (a seen mark by who saw it), how many chose it when more
// than one, and the person's own.
function reactionsName(message) {
  const each = reactionsOf(message, props.me).map((reaction) => [
    reaction.emoji === SEEN ? seenMark(message).label : reaction.emoji,
    reaction.count > 1 ? String(reaction.count) : "",
    reaction.mine ? "(yours)" : ""
  ].filter(Boolean).join(" "));
  return `Reactions: ${each.join(", ")}`;
}

// The commands a bot ran in one reply (D-47) open to show each script and its output. Lines
// saved before commands were grouped carry a single `command`.
const commandsOf = (message) => message.body.commands || (message.body.command ? [message.body.command] : null);
const openCommands = ref(new Set());
// A person the reader blocked (D-227): their messages show as one line until the reader chooses Show for one.
const blocks = useBlocks();
const shownBlocked = ref(new Set());
const hiddenAsBlocked = (message) => message.role === "user" && message.authorUserId != null && message.authorUserId !== String(props.me)
  && blocks.isBlocked(message.authorUserId) && !shownBlocked.value.has(message.id);
function showBlocked(messageId) {
  shownBlocked.value = new Set([...shownBlocked.value, messageId]);
}
function toggleCommand(id) {
  const next = new Set(openCommands.value);
  if (!next.delete(id)) next.add(id);
  openCommands.value = next;
}

const emit = defineEmits(["take-over", "use-computer", "secure-form", "settle-draft", "manage-rules", "settle-handover", "choose", "answer", "focus-composer", "connect", "decline-connect", "react", "reply", "copy", "copy-image", "retry", "open-skill", "cancel-request", "open-page", "open-direct", "open-chat", "stop-work", "open-computer", "say"]);

/**
 * Amazing mode's one-account card (connectLine.js): the newest connect card still waiting holds its account line, the
 * older ones their Connect, so one form at a time, and none takes the focus as the chat opens on an old one.
 * @type {import("./connectLine.js").ConnectLine}
 */
const connectLine = inject(CONNECT_LINE_KEY, NO_CONNECT_LINE);
const inlineConnect = computed(() => {
  if (!connectLine.on.value) return null;
  const waiting = props.messages.findLast((message) => message.kind === "connect" && !message.body.soon &&
    ["waiting", "connecting"].includes(message.body.status) && !message.body.signedIn);
  return waiting ? waiting.id : null;
});

/**
 * Suggested replies (suggest_replies): in amazing mode, where forms are cards (chatCardHost.js), the newest bot reply
 * that carries them shows them as chips under it, until the person writes after it or a bot replies again without any
 * (cards under that reply don't count). A chip sends its words as the person's message. Classic shows none.
 * @type {import("./chatCardHost.js").ChatCardHost}
 */
const cardHost = inject(CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST);
const suggestedId = computed(() => {
  if (!cardHost.on?.value) return null;
  const newest = props.messages.findLast((message) => message.kind === "text");
  return newest?.role === "bot" && newest.body.suggestions?.length && !newest.pending ? newest.id : null;
});
const sendSuggestion = (text) => emit("say", text);

// A line naming another chat of the person's (the Making apps chat an app went to, 19 Dec 2026): its Open opens it.
const openLinkedChat = (message) => emit("open-chat", String(message.body.chatId));

// Right-click menus: on a message, Reply, Copy and Copy reference, with a bot's or another person's adding a row of
// reactions (D-114); on a picture, copy or save it. Selected words and links keep the browser's own menu, so a part of a
// message can still be copied. `message` is the message the reactions are for.
const contextMenu = ref({ open: false, target: [0, 0], items: [], reactions: [], message: null });
function openMessageMenu(event, message) {
  if (message.pending || message.failed || closestElement(event.target, "a[href]")) return;
  if (window.getSelection()?.toString().trim()) return;
  event.preventDefault();
  showMessageMenu(message, [event.clientX, event.clientY]);
}
function showMessageMenu(message, target) {
  contextMenu.value = {
    open: true,
    target,
    items: messageMenuItems(message, { reply: (chosen) => emit("reply", chosen), copy: (copied) => emit("copy", copied), added: addedTo(message) }),
    reactions: mayReact(message, props.me) ? MENU_REACTIONS : [],
    message
  };
}
// A message's touch in amazing mode (design P14, useTouchGestures.js): swiped right is Reply, held still its menu.
const { start: touchStart, move: touchMove, end: touchEnd, pullOf } = useTouchGestures({
  takes: (message) => Boolean(cardHost.on?.value) && !message.pending && !message.failed,
  hold: showMessageMenu,
  swipe: (message) => emit("reply", message)
});
// A message's React and More: one popup of each for the whole timeline, opened at the button pressed, rather than two
// made with every message (a page of a hundred made three hundred components for them, speed pass). React's is a row
// of reaction buttons; More's a menu (MercbotMenu) named More, as its button is. Pressing the button again closes it,
// and closing gives the focus back to the button when it was in the popup: neither has an opener of its own, which
// Vuetify would give it back to.
const ACTION_MENU_ID = `mb-message-actions-${useId()}`;
const actionMenu = ref({ open: false, kind: "", target: null, message: null });
const actionShown = (kind) => actionMenu.value.open && actionMenu.value.kind === kind;
function setActionShown(open) {
  if (!open) actionMenu.value = { ...actionMenu.value, open: false };
}
// What a copy built on Mercbot adds to a message's menus (extensions.js messageActions, D-226), in both of them.
const addedTo = (message) => addedItems(extensions.messageActions, message, { chat: props.chat, me: props.me });
const moreAdded = computed(() => (actionMenu.value.message ? addedTo(actionMenu.value.message) : []));
const actionOpen = (message, kind) => actionMenu.value.open && actionMenu.value.kind === kind && actionMenu.value.message === message;
// Whether the menu was open at this button when it was pressed: the press closes it (the click outside it), and the
// click that follows leaves it closed.
let pressedOpen = false;
function pressAction(event) {
  pressedOpen = actionMenu.value.open && actionMenu.value.target === event.currentTarget;
}
function openAction(event, kind, message) {
  const again = pressedOpen;
  pressedOpen = false;
  if (again) {
    actionMenu.value = { ...actionMenu.value, open: false };
    return;
  }
  actionMenu.value = { open: true, kind, target: event.currentTarget, message };
}
watch(() => actionMenu.value.open, (open) => {
  const button = actionMenu.value.target;
  if (open || !button?.isConnected) return;
  nextTick(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body || closestElement(focused, ".v-overlay__content")) button.focus();
  });
});

// A message's React, Reply and More are named by one tooltip for the whole timeline, moved to the button hovered (after
// MercbotTooltip.vue's 330 ms) or reached by keyboard, rather than a tooltip made with every message, as their menus
// aren't either (speed pass). None on a device without hover, as MercbotTooltip.vue: a tap counted as hovering would
// leave it over the screen; the buttons' own names still say what they are.
const noHover = pageMatchesMedia("(hover: none)");
const actionTip = ref({ open: false, target: null, text: "" });
let tipTimer = null;
function showActionTip(event) {
  const button = closestElement(event.target, ".mb-action");
  if (!button || noHover || actionMenu.value.open) return;
  clearTimeout(tipTimer);
  const show = () => { actionTip.value = { open: true, target: button, text: button.getAttribute("aria-label") || "" }; };
  if (event.type !== "focusin") tipTimer = setTimeout(show, 330);
  else if (button.matches(":focus-visible")) show();
}
function hideActionTip(event) {
  const button = closestElement(event.target, ".mb-action");
  if (event.relatedTarget && button?.contains(event.relatedTarget)) return;
  clearTimeout(tipTimer);
  if (actionTip.value.open) actionTip.value = { ...actionTip.value, open: false };
}
watch(() => actionMenu.value.open, (open) => open && hideActionTip({}));
onBeforeUnmount(() => clearTimeout(tipTimer));

// Picking the reaction already chosen takes it off.
const toggledReaction = (message, emoji) => (myReaction(message, props.me) === emoji ? null : emoji);
// A reaction picked in the React popup, its row or More reactions.
function reactWith(emoji) {
  const { message } = actionMenu.value;
  emit("react", { message, emoji: toggledReaction(message, emoji) });
}
function reactFromMenu(emoji) {
  const { message } = contextMenu.value;
  emit("react", { message, emoji: toggledReaction(message, emoji) });
}
// The picture is the one right-clicked, as it shows; it's saved under `fileName`.
function openPictureMenu(event, fileName) {
  event.preventDefault();
  const picture = { src: event.currentTarget.src, fileName };
  contextMenu.value = {
    open: true,
    target: [event.clientX, event.clientY],
    items: pictureMenuItems(picture, { copyPicture: (src) => emit("copy-image", src), savePicture: savePictureAsFile }),
    reactions: [],
    message: null
  };
}

// Every address for a message's files, pages and screenshots names its chat (D-112 R6): a file is in its folder, or in
// the folder of the bot that wrote the message, and a screenshot is from the chat's computer (D-197).
const chatId = computed(() => String(props.chat.id));
const fileOf = (message, path, download = false) => fileUrl(botOf(message), path, { download, chat: chatId.value });
const shotOf = (name) => screenshotUrl(chatId.value, name);
const openPage = (message, path) => emit("open-page", { path, botId: botOf(message), chatId: chatId.value });

// A skill link in a bot reply opens that skill; a page named by its path opens the page (D-74), as does one named
// without its folder, found among the chat's pages (richText.js pageNamed).
function clickRich(event, message) {
  const page = closestElement(event.target, "[data-page]");
  if (page) {
    event.preventDefault();
    openPage(message, page.dataset.page);
    return;
  }
  const named = closestElement(event.target, "[data-page-name]");
  if (named) {
    event.preventDefault();
    openPage(message, pageNamed(named.dataset.pageName, props.messages));
    return;
  }
  const link = closestElement(event.target, "[data-skill]");
  if (!link) return;
  event.preventDefault();
  emit("open-skill", link.dataset.skill);
}

// Screenshots from the chat's computer: skeleton until loaded, then a lightbox. One whose picture didn't load (the
// computer's files cleared) says so in its tile. Inside a phone app a picture's address is "" until its signed link
// comes (serverAddress.js): no picture is drawn meanwhile, as the browser counts one with no address as failed.
const loadedShots = ref({});
const failedShots = ref({});
const shotFailed = (name) => { failedShots.value = { ...failedShots.value, [name]: true }; };
// A picture a bot drew, a chart or an image attached to a message whose file didn't load (deleted, or the server
// couldn't send it) says so in its tile, at the tile's size, and opens nothing. Keyed by its address.
const failedPictures = ref({});
const pictureFailed = (src) => { failedPictures.value = { ...failedPictures.value, [src]: true }; };
const lightbox = ref(null);
// A secure form the bot asked for, open in its dialog.
const secureForm = ref(null);
const secureFormOpen = computed({ get: () => Boolean(secureForm.value), set: (value) => { if (!value) secureForm.value = null; } });
function answerSecureForm(answer) {
  const message = secureForm.value;
  secureForm.value = null;
  emit("secure-form", { message, answer });
}

// Files the bot saved (D-20): a card each, opening the viewer. Pages open in place of the chat (D-74).
const viewing = ref(null);
const viewingView = ref(null);
// A file sent with a message opens the same viewer (D-114, 2026-12-07).
function preview(message, file) {
  viewing.value = { ...file, botId: botOf(message) };
}
function editedOnComputer() {
  viewing.value = null;
  emit("use-computer", {});
}
// A card waits for the person whose message made it; everyone else sees whom (D-46, R4).
const waitingFor = (message) => (message.body?.for && String(message.body.for.id) !== props.me ? message.body.for.name : "");
function secureStatus(message) {
  if (message.body.status === "submitted") return "Submitted ✓";
  if (message.body.status === "closed") return "Closed";
  return waitingFor(message) ? `Waiting for ${waitingFor(message)}` : "Your bot never sees what you type";
}

// Question cards: chosen badges take the colour of the bot that asked, black bots use blue.
const choiceStyle = (message) => {
  const color = authorFor(message)?.bot?.color ?? null;
  return { "--mb-choice": choiceColor(color), "--mb-on-choice": onChoiceColor(color) };
};
const picks = ref({});
// Another repository the person chose on a bot's GitHub card (D-128), by card, until they answer it.
const githubPicks = ref({});

/** A card's question; a GitHub card names the repository the person chose on it instead of the bot's. */
const questionOf = (message) => (githubPicks.value[message.id] && isOpen(message) && message.body.repository
  ? message.body.question.replace(message.body.repository.fullName, githubPicks.value[message.id].fullName) : message.body.question);

function chosenList(message) {
  return [].concat(message.body.chosen || []);
}

function isOpen(message) {
  return !message.body.chosen && !message.body.inactive;
}

// The question the apps tour points at while the bot waits for its answer (D-278, `data-tour="question"`): the newest
// open one the reader answers, so several on screen give it one.
const tourQuestionId = computed(() =>
  props.messages.findLast((message) => message.kind === "choice" && isOpen(message) && !waitingFor(message))?.id ?? null);

function clickOption(message, option) {
  if (!isOpen(message)) return;
  if (message.body.purpose === "bot-name") {
    emit("choose", option);
  } else if (message.body.purpose === "github-repo") {
    emit("answer", { message, selected: [option], repository: githubPicks.value[message.id]?.fullName || null });
  } else if (!message.body.multi) {
    emit("answer", { message, selected: [option] });
  } else {
    const current = picks.value[message.id] || [];
    picks.value = {
      ...picks.value,
      [message.id]: current.includes(option) ? current.filter((entry) => entry !== option) : [...current, option]
    };
  }
}

function isPicked(message, option) {
  return chosenList(message).includes(option) || (picks.value[message.id] || []).includes(option);
}

function shownOptions(message) {
  const options = message.body.options.map((option, index) => ({ option, letter: LETTERS[index] }));
  return message.body.chosen ? options.filter((entry) => chosenList(message).includes(entry.option)) : options;
}

// The status line: the faces of the bots working, or, with none named, the chat's one bot in its mood.
const statusFaces = computed(() => {
  if (props.statusBots.length) return props.statusBots;
  return props.chat.bots?.length === 1 ? [botFace(props.chat.bots[0])] : [];
});
// One live screen of the chat's computer (D-187, D-197): under the status line while its bots work, else in its newest
// card.
const liveCards = computed(() => liveHandovers(props.messages, Boolean(props.status)));

// A card has at most five options, and its own answer ("Something else") after them: six letters.
const LETTERS = ["A", "B", "C", "D", "E", "F"];
// The timeline's items that only mark where messages fall (the time after a gap, where the unread start, a time the server
// stamps); every other item is an article of its own, which a screen reader moves through one by one.
const SEPARATORS = new Set(["timestamp", "gap-stamp", "new-divider"]);
const GAP_MS = 20 * 60 * 1000;
const dayTime = new Intl.DateTimeFormat(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" });
const todayTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function stampText(iso) {
  const date = new Date(iso);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return `Today ${todayTime.format(date)}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday ${todayTime.format(date)}`;
  return dayTime.format(date);
}

// A timestamp goes above any message that follows a long gap, and the "new" divider above the first message, not the
// person's own, that they hadn't seen when they opened the chat.
const firstUnreadId = computed(() => {
  if (props.unreadAfter === null) return null;
  const after = Number(props.unreadAfter);
  return props.messages.find((message) => !authorFor(message)?.mine && message.kind !== "timestamp" && Number(message.id) > after)?.id ?? null;
});

const items = computed(() => {
  const result = [];
  let previous = null;
  for (const message of props.messages) {
    if (message.id === firstUnreadId.value) result.push({ id: `new-${message.id}`, kind: "new-divider", body: {} });
    const gap = previous && message.createdAt && previous.createdAt
      ? new Date(message.createdAt) - new Date(previous.createdAt)
      : 0;
    if (gap >= GAP_MS && message.kind !== "timestamp") {
      result.push({ id: `stamp-${message.id}`, kind: "gap-stamp", body: { text: stampText(message.createdAt) } });
    }
    result.push(message);
    previous = message;
  }
  return withAsleepNotes(result, props.chat, props.messages, props.me);
});

/** @type {() => boolean} Newest first on a chat's first draw, the older ones going in after, unless drawn whole (timelineWindow.js). */
const drawnWhole = inject(TIMELINE_WHOLE_KEY, () => false);
const { shown: shownItems, hidden: hiddenItems, actionsDrawn } = useTimelineWindow({ items: () => items.value, chat: () => String(props.chat?.id ?? ""), whole: drawnWhole });

function spacing(index) {
  const current = items.value[index];
  const previous = items.value[index - 1];
  if (!previous) return "first";
  if (previous.kind === "gap-stamp") return "after-stamp";
  const sameTurn = previous.kind === "text" && current.kind === "text" && keyFor(previous) === keyFor(current);
  return sameTurn ? "same-turn" : "turn";
}

// A link from outside (a calendar event's page, a Drive file, an app's page) opens only a web address: one at any other
// (javascript:, data:) would run in this page when pressed, so it shows its words with no link (security pass), as a
// page's links (pageMessages.js) and a reply's (richText.js) do.
function webLink(href) {
  try {
    return ["http:", "https:"].includes(new URL(String(href ?? "")).protocol) ? String(href) : "";
  } catch {
    return "";
  }
}

// A Drive file's date as the provider gave it; one that can't be read is left out, as the format would throw and stop the
// whole chat drawing (quality pass).
const fileDay = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const fileDate = (iso) => {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? fileDay.format(date) : "";
};
</script>

<template>
  <div class="mb-timeline">
    <div
      v-for="(message, shownAt) in shownItems"
      :key="message.id"
      :data-message-id="message.id"
      :role="SEPARATORS.has(message.kind) ? undefined : 'article'"
      class="mb-timeline__item"
      :class="`mb-timeline__item--${spacing(hiddenItems + shownAt)}`"
    >
      <p v-if="message.kind === 'timestamp'" class="mb-timeline__centred">
        {{ stampText(message.body.at) }}
      </p>

      <p v-else-if="message.kind === 'new-divider'" class="mb-timeline__new" role="separator">new</p>

      <p v-else-if="message.kind === 'event' && message.body.name" class="mb-timeline__centred">
        {{ message.body.text }}
        <v-icon v-if="message.body.icon === 'routine'" icon="$schedule" size="12" class="mb-timeline__event-icon mb-timeline__event-icon--inline" />
        <v-icon v-else-if="message.body.icon === 'voice'" icon="$graphicEq" size="12" class="mb-timeline__event-icon mb-timeline__event-icon--inline" />
        {{ message.body.name }}
        <button v-if="message.body.chatId" type="button" class="mb-timeline__event-link mb-timeline__event-open" :aria-label="`Open ${message.body.name}`" @click="openLinkedChat(message)">Open</button>
      </p>

      <div v-else-if="message.kind === 'event' && commandsOf(message)" class="mb-timeline__centred mb-command">
        <button type="button" class="mb-command__toggle" :aria-expanded="openCommands.has(message.id)" @click="toggleCommand(message.id)">
          <v-icon icon="$terminal" size="12" class="mb-timeline__event-icon" />
          {{ message.body.text }}
          <v-icon :icon="openCommands.has(message.id) ? '$collapse' : '$expand'" size="14" />
        </button>
        <template v-if="openCommands.has(message.id)">
          <pre v-for="(command, commandIndex) in commandsOf(message)" :key="commandIndex" class="mb-command__detail"><span class="mb-command__why">{{ command.why }}{{ command.exitCode ? ` (exit ${command.exitCode})` : "" }}</span>
<span class="mb-command__script">{{ command.script }}</span>{{ command.output ? `\n\n${command.output}` : "" }}</pre>
        </template>
      </div>

      <p v-else-if="message.kind === 'gap-stamp' || message.kind === 'event' || message.kind === 'asleep-note'" class="mb-timeline__centred">
        <v-icon v-if="message.body.icon === 'routine'" icon="$schedule" size="12" class="mb-timeline__event-icon" />
        <v-icon v-else-if="message.body.icon === 'command'" icon="$terminal" size="12" class="mb-timeline__event-icon" />
        <!-- A person taking over the chat's computer, or handing it back (D16). -->
        <v-icon v-else-if="message.body.icon === 'computer'" icon="$laptop" size="12" class="mb-timeline__event-icon" />
        {{ message.body.text }}
        <!-- A calendar change links to the event in its own app. -->
        <a v-if="webLink(message.body.link)" :href="webLink(message.body.link)" target="_blank" rel="noopener" class="mb-timeline__event-link">
          <MercbotPluginLogo v-if="message.body.app" :plugin="message.body.app" :size="14" />
          {{ message.body.linkText || "Open" }}
        </a>
        <!-- Undo for a change a bot or Mercbot made when asked; Open where Mercbot took the person or opened a card. -->
        <MercbotLineChips :message="message" :me="me" />
      </p>

      <p v-else-if="message.kind === 'error'" class="mb-timeline__error" role="alert" @contextmenu="openMessageMenu($event, message)">
        {{ message.body.text }}
        <button type="button" class="mb-timeline__retry" @click="emit('retry', message)">Try again</button>
      </p>

      <p v-else-if="message.kind === 'text' && hiddenAsBlocked(message)" class="mb-timeline__centred mb-timeline__blocked">
        Message from someone you blocked
        <button type="button" class="mb-timeline__retry" aria-label="Show this message from someone you blocked" @click="showBlocked(message.id)">Show</button>
      </p>

      <div
        v-else-if="message.kind === 'text'"
        class="mb-message"
        :class="[`mb-message--${sideFor(message)}`, {
          'mb-message--reacted': reactionsOf(message, me).length,
          'mb-message--speaker': speakerOf(message),
          'mb-message--labelled': runStart(hiddenItems + shownAt),
          'mb-message--gestures': cardHost.on?.value, 'mb-message--pulled': pullOf(message)
        }]"
        :style="pullOf(message) ? { transform: `translateX(${pullOf(message)}px)` } : null"
        @contextmenu="openMessageMenu($event, message)"
        @pointerdown="touchStart($event, message)"
        @pointermove="touchMove"
        @pointerup="touchEnd"
        @pointercancel="touchEnd($event, true)"
      >
        <!-- Who speaks, heading their run of messages, so a screen reader moves from one speaker to the next by heading. -->
        <span v-if="runStart(hiddenItems + shownAt)" class="mb-speaker" role="heading" aria-level="3" :style="speakerOf(message).person ? null : { color: labelColor(speakerOf(message).bot.color) }">{{ speakerOf(message).name }}</span>
        <span v-if="runEnd(hiddenItems + shownAt)" class="mb-speaker__avatar">
          <span v-if="speakerOf(message).person" class="mb-speaker__initial" aria-hidden="true">{{ speakerOf(message).initials }}</span>
          <MercbotAvatar v-else :bot="speakerOf(message).bot" :size="24" still />
        </span>
        <div class="mb-bubble" :class="[`mb-bubble--${sideFor(message)}`, { 'mb-bubble--pending': message.pending, 'mb-bubble--plain': several && sideFor(message) === 'user' }]">
          <blockquote v-if="message.body.replyTo" class="mb-bubble__quote">{{ namedText(message.body.replyTo.text) }}</blockquote>
          <blockquote v-for="quote in message.body.quotes || []" :key="quote" class="mb-bubble__quote">{{ quote }}</blockquote>
          <template v-for="file in message.body.attachments || []" :key="file.name">
            <!-- A picture the person sent shows as itself. -->
            <span v-if="file.path && /^image\//u.test(file.type || '')" class="mb-bubble__frame">
              <span
                v-if="failedPictures[fileOf(message, file.path)]"
                class="mb-bubble__picture mb-bubble__picture--failed mb-picture-failed"
                role="img"
                :aria-label="`Image that couldn't load: ${file.name}`"
              ><v-icon icon="$image" size="24" aria-hidden="true" /><span class="mb-picture-failed__words">This image couldn't load.</span></span>
              <button
                v-else-if="fileOf(message, file.path)"
                type="button"
                class="mb-bubble__open"
                :aria-label="`Preview ${file.name}`"
                @click="preview(message, file)"
              >
                <img
                  class="mb-bubble__picture"
                  :src="fileOf(message, file.path)"
                  :alt="file.name"
                  @error="pictureFailed(fileOf(message, file.path))"
                  @contextmenu.stop="openPictureMenu($event, file.name)"
                >
              </button>
            </span>
            <component
              :is="file.path ? 'button' : 'div'"
              v-else
              :type="file.path ? 'button' : undefined"
              class="mb-bubble__file"
              :aria-label="file.path ? `Preview ${file.name}` : undefined"
              @click="file.path && preview(message, file)"
            >
              <v-icon :icon="fileKind(file.name).icon" size="14" />
              <span class="mb-bubble__file-name">{{ file.name }}</span>
              <span class="mb-bubble__file-size">{{ formatSize(file.size) }}</span>
            </component>
          </template>
          <template v-if="message.body.bullets">
            <p class="mb-bubble__text">{{ message.body.heading }}</p>
            <ul class="mb-bubble__bullets">
              <li v-for="bullet in message.body.bullets" :key="bullet">{{ bullet }}</li>
            </ul>
          </template>
          <!-- eslint-disable-next-line vue/no-v-html -- markdown-it escapes raw HTML (html: false) -->
          <div v-else-if="message.role === 'bot'" class="mb-rich" @click="clickRich($event, message)" v-html="richWithMentions(message)" />
          <p v-else-if="message.body.text" class="mb-bubble__text">
            <template v-for="(part, partIndex) in mentionParts(message.body.text, message.body.mentions, message.body.skills, message.body.mentionedPeople)" :key="partIndex">
              <span v-if="part.bot" class="mb-bubble__mention" :style="{ color: tokenTint(part.bot.color) }">
                <MercbotAvatar :bot="part.bot" :size="14" still />{{ part.bot.name }}
              </span>
              <!-- The person reading, mentioned: marked, as a screen reader says it too. -->
              <component :is="part.person.id === String(me) ? 'mark' : 'span'" v-else-if="part.person" class="mb-bubble__mention mb-bubble__mention--person" :class="{ 'mb-bubble__mention--me': part.person.id === String(me) }">@{{ part.person.name }}</component>
              <span v-else-if="part.everyone" class="mb-bubble__mention"><v-icon icon="$groupFilled" size="14" />everyone</span>
              <span v-else-if="part.app" class="mb-bubble__mention">@{{ part.app }}</span>
              <span v-else-if="part.skill" class="mb-bubble__mention"><v-icon icon="$menuBook" size="14" />{{ part.skill }}</span>
              <template v-else>{{ part.text }}</template>
            </template>
          </p>
          <!-- Bots just added together, introduced by the main bot (D-109): a [Message] for each opens its direct chat. -->
          <div v-if="message.body.team?.length" class="mb-bubble__team">
            <button
              v-for="member in message.body.team"
              :key="member.botId"
              type="button"
              class="mb-bubble__team-member"
              :aria-label="`Message ${member.name}`"
              @click="emit('open-direct', String(member.botId))"
            >
              <MercbotAvatar :bot="{ id: member.botId, name: member.name, color: member.color, shape: member.shape }" :size="20" still />
              <span>{{ member.name }}</span>
              <span class="mb-bubble__team-action">Message</span>
            </button>
          </div>
          <span v-if="message.body.chip" class="mb-bubble__chip">
            <v-icon icon="$deployedCode" size="13" />{{ message.body.chip }}
          </span>

          <!-- Everyone's reactions (D-114): each emoji once, with how many, the person's own ringed; one picture, named
               with them all for a screen reader. -->
          <span v-if="reactionsOf(message, me).length" class="mb-reaction" :class="sideFor(message) === 'user' ? 'mb-reaction--left' : 'mb-reaction--right'" role="img" :aria-label="reactionsName(message)">
            <span v-for="reaction in reactionsOf(message, me)" :key="reaction.emoji" class="mb-reaction__one" :class="{ 'mb-reaction__one--mine': reaction.mine }"><MercbotTinyCloud v-if="reaction.emoji === SEEN" v-bind="seenMark(message)" :size="18" /><template v-else>{{ reaction.emoji }}</template><span v-if="reaction.count > 1" class="mb-reaction__count">{{ reaction.count }}</span></span>
          </span>
        </div>

        <!-- React opens the timeline's one picker of reactions (a dialog, its popup being a row of buttons) and More its one menu (actionMenu), at the button pressed. -->
        <div
          v-if="!message.pending && !message.failed"
          class="mb-actions"
          @pointerover="showActionTip"
          @pointerout="hideActionTip"
          @pointerdown="hideActionTip"
          @focusin="showActionTip"
          @focusout="hideActionTip"
        >
          <template v-if="!actionsDrawn">
            <span v-if="mayReact(message, me)" class="mb-action-place" />
            <span class="mb-action-place" />
            <span class="mb-action-place" />
          </template>
          <v-btn
            v-else-if="mayReact(message, me)"
            icon="$mood"
            size="x-small"
            variant="text"
            density="comfortable"
            class="mb-action"
            aria-label="React"
            aria-haspopup="dialog"
            :aria-expanded="String(actionOpen(message, 'react'))"
            :aria-controls="actionOpen(message, 'react') ? ACTION_MENU_ID : undefined"
            @pointerdown="pressAction"
            @click="openAction($event, 'react', message)"
            @keydown.down.prevent="openAction($event, 'react', message)"
          />
          <v-btn v-if="actionsDrawn" icon="$reply" size="x-small" variant="text" density="comfortable" class="mb-action" aria-label="Reply" @click="emit('reply', message)" />
          <v-btn
            v-if="actionsDrawn"
            icon="$moreHoriz"
            size="x-small"
            variant="text"
            density="comfortable"
            class="mb-action"
            aria-label="More"
            aria-haspopup="menu"
            :aria-expanded="String(actionOpen(message, 'more'))"
            :aria-controls="actionOpen(message, 'more') ? ACTION_MENU_ID : undefined"
            @pointerdown="pressAction"
            @click="openAction($event, 'more', message)"
            @keydown.down.prevent="openAction($event, 'more', message)"
          />
        </div>
        <p v-if="message.failed" class="mb-message__failed">
          Not sent.
          <button type="button" class="mb-timeline__retry" @click="emit('retry', message)">Try again</button>
        </p>
      </div>

      <!-- What refused work needs one person to do first (D-281): only they can do it. -->
      <MercbotAskCard v-else-if="message.kind === 'choice' && message.body.purpose === 'ask'" :message="message" :me="me" :data-tour="message.id === tourQuestionId ? 'question' : undefined" @answer="emit('answer', $event)" />

      <section
        v-else-if="message.kind === 'choice'"
        class="mb-card mb-choice"
        :class="{ 'mb-choice--answered': message.body.chosen, 'mb-choice--inactive': message.body.inactive }"
        :style="choiceStyle(message)"
        :aria-label="questionOf(message)"
        :data-tour="message.id === tourQuestionId ? 'question' : undefined"
      >
        <p class="mb-choice__question">{{ questionOf(message) }}</p>
        <p v-if="message.body.subline" class="mb-choice__subline">{{ message.body.subline }}</p>
        <!-- A change of text the person approves, or text going into a bot's knowledge (MercbotChangeText.vue). -->
        <MercbotChangeText v-if="message.body.change" :body="message.body" :answered="Boolean(message.body.chosen)" />
        <!-- A room a bot proposes (start_room, D-122): who is in it and its brief; once started, the room to open. -->
        <MercbotRoomProposal v-if="message.body.action?.id === 'start_room'" :room="message.body.action.args" :done="message.body.done" :bots="bots" @open-chat="emit('open-chat', $event)" />
        <!-- A repository a bot asks to use in its commands (D-128): the one it proposed, or another the person finds. -->
        <MercbotGithubRepoPick v-if="message.body.purpose === 'github-repo' && message.body.repository" :proposed="message.body.repository" :picked="isOpen(message) ? githubPicks[message.id] || null : null" :open="isOpen(message) && !waitingFor(message)" @pick="githubPicks = { ...githubPicks, [message.id]: $event }" />
        <p v-if="waitingFor(message) && isOpen(message)" class="mb-choice__subline">Waiting for {{ waitingFor(message) }}'s OK</p>
        <div v-if="!waitingFor(message) || !isOpen(message)" class="mb-choice__options">
          <button
            v-for="entry in shownOptions(message)"
            :key="entry.option"
            type="button"
            class="mb-choice__option"
            :class="{ 'mb-choice__option--picked': isPicked(message, entry.option) }"
            :disabled="!isOpen(message)"
            :aria-pressed="message.body.multi || !isOpen(message) ? isPicked(message, entry.option) : undefined"
            @click="clickOption(message, entry.option)"
          >
            <span class="mb-choice__badge">{{ entry.letter }}</span>
            <span>{{ entry.option }}</span>
          </button>
          <button
            v-if="message.body.openOption && isOpen(message)"
            type="button"
            class="mb-choice__option mb-choice__option--open"
            @click="emit('focus-composer')"
          >
            <span class="mb-choice__badge">{{ LETTERS[message.body.options.length] }}</span>
            <span>{{ message.body.openOption }}</span>
          </button>
        </div>
        <div v-if="message.body.multi && isOpen(message)" class="mb-choice__done">
          <MercbotPill
            tone="dark"
            :disabled="!(picks[message.id] || []).length"
            @click="emit('answer', { message, selected: picks[message.id] })"
          >
            Done
          </MercbotPill>
        </div>
      </section>

      <div
        v-else-if="message.kind === 'screenshots'"
        class="mb-shots"
        :class="{ 'mb-shots--single': message.body.images.length === 1 }"
      >
        <template v-for="image in message.body.images" :key="image.name">
          <div v-if="failedShots[image.name]" class="mb-shot mb-shot--failed" role="img" :aria-label="`Screenshot that couldn't load: ${image.caption}`">
            <v-icon icon="$image" size="24" aria-hidden="true" />
            <span class="mb-shot__failed">This screenshot couldn't load.</span>
          </div>
          <button
            v-else
            type="button"
            class="mb-shot"
            :aria-label="`Open screenshot: ${image.caption}`"
            @click="lightbox = { src: shotOf(image.name), caption: image.caption, fileName: image.name }"
          >
            <img
              v-if="shotOf(image.name)"
              :src="shotOf(image.name)"
              :alt="image.caption"
              :class="{ 'mb-shot__img--loaded': loadedShots[image.name] }"
              @load="loadedShots = { ...loadedShots, [image.name]: true }"
              @error="shotFailed(image.name)"
              @contextmenu="openPictureMenu($event, image.name)"
            >
          </button>
        </template>
      </div>

      <MercbotDraftCard v-else-if="message.kind === 'draft'" :key="`${message.id}-${message.body.status}`" :message="message" :waiting-for="waitingFor(message)" @settle="(answer, onFail) => emit('settle-draft', { message, answer, onFail })" @manage-rules="emit('manage-rules')" />

      <MercbotAppDraftCard v-else-if="message.kind === 'app_draft'" :message="message" :chat-id="chat.id" :seated="!chat.visiting" />
      <MercbotFieldRemovalCard v-else-if="message.kind === 'field_removal'" :message="message" />
      <MercbotVoiceMemo v-else-if="message.kind === 'voice'" :bot-id="botOf(message)" :chat-id="chatId" :memo="message.body" />

      <div v-else-if="message.kind === 'pictures'" class="mb-pictures">
        <template v-for="image in message.body.images" :key="image.path">
          <div
            v-if="failedPictures[fileOf(message, image.path)]"
            class="mb-pictures__open mb-picture-failed"
            role="img"
            :aria-label="`Picture that couldn't load: ${image.caption}`"
          >
            <v-icon icon="$image" size="24" aria-hidden="true" />
            <span class="mb-picture-failed__words">This picture couldn't load.</span>
          </div>
          <button
            v-else
            type="button"
            class="mb-pictures__open"
            :aria-label="`Open picture: ${image.title}`"
            @click="lightbox = { src: fileOf(message, image.path), caption: image.caption, fileName: `${image.title}.png` }"
          >
            <img
              v-if="fileOf(message, image.path)"
              :src="fileOf(message, image.path)"
              :alt="image.caption"
              @error="pictureFailed(fileOf(message, image.path))"
              @contextmenu="openPictureMenu($event, `${image.title}.png`)"
            >
          </button>
        </template>
      </div>

      <figure v-else-if="message.kind === 'chart'" class="mb-chart">
        <div
          v-if="failedPictures[fileOf(message, message.body.path)]"
          class="mb-chart__open mb-chart__open--failed mb-picture-failed"
          role="img"
          :aria-label="`Chart that couldn't load: ${message.body.caption}`"
        >
          <v-icon icon="$image" size="24" aria-hidden="true" />
          <span class="mb-picture-failed__words">This chart couldn't load.</span>
        </div>
        <button
          v-else
          type="button"
          class="mb-chart__open"
          :style="{ background: PAPER }"
          :aria-label="`Open chart: ${message.body.title}`"
          @click="lightbox = { src: fileOf(message, message.body.path), caption: message.body.caption, fileName: `${message.body.title}.png` }"
        >
          <img
            v-if="fileOf(message, message.body.path)"
            :src="fileOf(message, message.body.path)"
            :alt="message.body.caption"
            @error="pictureFailed(fileOf(message, message.body.path))"
            @contextmenu="openPictureMenu($event, `${message.body.title}.png`)"
          >
        </button>
      </figure>

      <!-- A page deleted from the Library keeps its card, which no longer opens. -->
      <MercbotPageCard
        v-else-if="message.kind === 'page'"
        :bot-id="botOf(message) || ''"
        :chat-id="chatId"
        :page="message.body"
        @open="openPage(message, message.body.path)"
      />

      <MercbotViewCard v-else-if="message.kind === 'view'" :message="message" @open="viewingView = $event" />

      <div v-else-if="message.kind === 'files'" class="mb-files">
        <button
          v-for="file in message.body.files"
          :key="file.path"
          type="button"
          class="mb-files__card"
          :aria-label="`Open ${file.name}`"
          @click="viewing = { ...file, botId: botOf(message) }"
        >
          <span class="mb-files__icon"><v-icon :icon="fileKind(file.name).icon" size="22" /></span>
          <span class="mb-files__text">
            <span class="mb-files__name">{{ file.name }}</span>
            <span class="mb-files__meta">{{ [fileKind(file.name).label, formatSize(file.size)].filter(Boolean).join(" · ") }}</span>
          </span>
        </button>
      </div>

      <!-- Files in a connected Drive or OneDrive, listed or just made. -->
      <ul v-else-if="message.kind === 'drive_files'" class="mb-drive-files" :aria-label="`Files in ${message.body.account}`">
        <li v-for="file in message.body.files" :key="file.id || file.link" class="mb-drive-files__row">
          <MercbotPluginLogo :plugin="message.body.app" :size="16" />
          <a v-if="webLink(file.link)" :href="webLink(file.link)" target="_blank" rel="noopener" class="mb-drive-files__name">{{ file.name }}</a>
          <span v-else class="mb-drive-files__name">{{ file.name }}</span>
          <span class="mb-drive-files__meta">{{ [file.kind, fileDate(file.modified)].filter(Boolean).join(" · ") }}</span>
        </li>
      </ul>

      <section v-else-if="message.kind === 'secure_form'" class="mb-secure-card" :aria-label="`Secure form for ${message.body.site}`">
        <span class="mb-secure-card__icon"><v-icon icon="$key" size="18" /></span>
        <span class="mb-secure-card__text">
          <span class="mb-secure-card__title">{{ message.body.form === "code" ? `Code for ${message.body.site}` : `Sign in to ${message.body.site}` }}</span>
          <span class="mb-secure-card__status">{{ secureStatus(message) }}</span>
        </span>
        <MercbotPill v-if="message.body.status === 'pending' && !waitingFor(message)" tone="dark" @click="secureForm = message">Open</MercbotPill>
      </section>

      <MercbotVaultCard v-else-if="message.kind === 'vault_item'" :chat-id="chatId" :message="message" :manages="manages" />

      <MercbotTodoCard v-else-if="message.kind === 'todos'" :message="message" />

      <MercbotRequestCard
        v-else-if="message.kind === 'bot_request'"
        :message="message"
        :waiting-for="waitingFor(message)"
        @cancel="(requestId, onFail) => emit('cancel-request', requestId, onFail)"
      />

      <MercbotDiscussionCard v-else-if="message.kind === 'discussion'" :message="message" :chat="chat" :me="me" :manages="manages" />

      <!-- The bots a bot suggests when asked, each added only by the person's Add (plan item 42). -->
      <MercbotHireCard v-else-if="message.kind === 'hire'" :message="message" :me="me" :bots="bots" :chat="chat" />

      <!-- The hand-over is on the chat's computer, which anyone here may take over (D16). -->
      <MercbotHandoverCard
        v-else-if="message.kind === 'handover'"
        :chat-id="chatId"
        :message="message"
        :me="me"
        :live="liveCards.has(String(message.id))"
        @take-over="(done) => emit('take-over', { message, done })"
        @settle="(outcome, onFail) => emit('settle-handover', { message, outcome, onFail })"
      />

      <!-- A kind of card a copy built on Mercbot adds (extensions.js). -->
      <component :is="addedCards.get(message.kind)" v-else-if="addedCards.has(message.kind)" :message="message" :chat="chat" />

      <template v-else-if="message.kind === 'connect'">
        <!-- A region named for the app it connects, as a screen reader finds it among the chat's cards. -->
        <section class="mb-card mb-connect" :class="{ 'mb-connect--line': inlineConnect === message.id }" :aria-label="`Connect ${message.body.app}`">
          <MercbotPluginLogo v-if="message.body.plugin" :plugin="message.body.plugin" :size="40" />
          <span v-else class="mb-connect__logo"><v-icon icon="$mail" size="24" /></span>
          <span class="mb-connect__text">
            <span class="mb-connect__app">
              {{ message.body.app }}
              <v-icon icon="$verified" size="14" class="mb-connect__verified" aria-label="Verified" />
            </span>
            <span class="mb-connect__subtitle">{{ message.body.subtitle }}</span>
          </span>
          <!-- Connected from this card: the bot carries on with the task by itself, at once or, while it's busy in the chat,
               once that's done (signedIn). -->
          <span v-if="message.body.status === 'connected' || message.body.signedIn" class="mb-connect__done"><v-icon icon="$check" size="16" />Connected</span>
          <span v-else-if="message.body.status === 'declined'" class="mb-connect__done">Not now</span>
          <!-- Every card can be turned down (the owner, 21 Dec 2026: "It must ALWAYS be able to cancel"): Not now closes it
               for good, and its bot reads that the person said no. -->
          <span v-else-if="inlineConnect !== message.id" class="mb-connect__actions">
            <MercbotPill v-if="!message.body.soon" @click="emit('decline-connect', message)">Not now</MercbotPill>
            <MercbotPill tone="dark" @click="emit('connect', message)">{{ message.body.button || "Connect" }}</MercbotPill>
          </span>
          <!-- Amazing mode: the newest card still waiting holds its one account line (connectLine.js). -->
          <MercbotConnectLine
            v-else
            class="mb-connect__line"
            :card="message"
            :home-name="homeName"
            @connect="emit('connect', message)"
            @decline="emit('decline-connect', message)"
          />
        </section>
        <p class="mb-connect__footnote">{{ message.body.footnote }}</p>
      </template>

      <!-- Suggested replies under the newest bot reply (suggestedId), each sent as the person's message when tapped. -->
      <div v-if="message.id === suggestedId" class="mb-suggestions" :class="{ 'mb-suggestions--speaker': speakerOf(message) }" role="group" aria-label="Suggested replies">
        <button v-for="suggestion in message.body.suggestions" :key="suggestion" type="button" class="mb-suggestion" @click="sendSuggestion(suggestion)">{{ suggestion }}</button>
      </div>
    </div>

    <MercbotContextMenu
      v-model="contextMenu.open"
      :target="contextMenu.target"
      :items="contextMenu.items"
      :reactions="contextMenu.reactions"
      :chosen-reaction="contextMenu.message ? myReaction(contextMenu.message, me) : null"
      @react="reactFromMenu"
    />
    <v-tooltip
      :model-value="actionTip.open"
      :target="actionTip.target"
      location="bottom"
      :offset="8"
      :open-on-hover="false"
      :open-on-focus="false"
      content-class="mb-tooltip"
    >
      <span class="mb-tooltip__text">{{ actionTip.text }}</span>
    </v-tooltip>
    <v-menu
      :model-value="actionShown('react')"
      :target="actionMenu.target"
      location="bottom"
      :offset="4"
      content-class="mb-popover mb-react-popover"
      @update:model-value="setActionShown"
    >
      <div v-if="actionMenu.kind === 'react' && actionMenu.message" :id="ACTION_MENU_ID" class="mb-react" role="dialog" aria-label="Reactions">
        <button
          v-for="emoji in QUICK_REACTIONS"
          :key="emoji"
          type="button"
          class="mb-react__emoji"
          :class="{ 'mb-react__emoji--chosen': myReaction(actionMenu.message, me) === emoji }"
          :aria-label="`React with ${emoji}`"
          @click="reactWith(emoji)"
        >
          {{ emoji }}
        </button>
        <v-menu location="bottom" :offset="4" content-class="mb-popover mb-react-popover">
          <template #activator="{ props: moreProps }">
            <button v-bind="moreProps" type="button" class="mb-react__emoji" aria-label="More reactions" aria-haspopup="dialog">
              <v-icon icon="$addReaction" size="18" />
            </button>
          </template>
          <div class="mb-react" role="dialog" aria-label="More reactions">
            <button
              v-for="emoji in MORE_REACTIONS"
              :key="emoji"
              type="button"
              class="mb-react__emoji"
              :class="{ 'mb-react__emoji--chosen': myReaction(actionMenu.message, me) === emoji }"
              :aria-label="`React with ${emoji}`"
              @click="reactWith(emoji)"
            >
              <MercbotTinyCloud v-if="emoji === SEEN" :size="20" />
              <template v-else>{{ emoji }}</template>
            </button>
          </div>
        </v-menu>
      </div>
    </v-menu>
    <MercbotMenu :model-value="actionShown('more')" :target="actionMenu.target" location="bottom" :offset="4" label="More" @update:model-value="setActionShown">
      <template #default="{ menu }">
        <v-list v-if="actionMenu.kind === 'more' && actionMenu.message" v-bind="menu" :id="ACTION_MENU_ID" density="compact" class="py-1" width="200">
          <v-list-item role="menuitem" min-height="32" class="px-3" @click="emit('copy', { text: plainText(actionMenu.message), what: 'Message' })">
            <span class="mb-menu-text">Copy</span>
          </v-list-item>
          <v-list-item v-if="referenceOf(actionMenu.message)" role="menuitem" min-height="32" class="px-3" @click="emit('copy', { text: referenceOf(actionMenu.message), what: 'Reference' })">
            <span class="mb-menu-text">Copy reference</span>
          </v-list-item>
          <v-list-item v-for="item in moreAdded" :key="item.title" role="menuitem" min-height="32" class="px-3" @click="item.run()">
            <span class="mb-menu-text">{{ item.title }}</span>
          </v-list-item>
        </v-list>
      </template>
    </MercbotMenu>
    <MercbotLightbox
      v-if="lightbox"
      :src="lightbox.src"
      :caption="lightbox.caption"
      :file-name="lightbox.fileName"
      @close="lightbox = null"
    />
    <MercbotSecureForm
      v-if="secureForm"
      v-model="secureFormOpen"
      :site="secureForm.body.site"
      :form="secureForm.body.form"
      :home-name="homeName"
      :can-save="manages"
      @submit="answerSecureForm({ action: 'submit', ...$event })"
      @close="answerSecureForm({ action: 'close' })"
    />
    <MercbotViewViewer v-if="viewingView" :slug="viewingView.path" :title="viewingView.title" @close="viewingView = null" />
    <MercbotFileViewer
      v-if="viewing"
      :bot-id="viewing.botId"
      :chat-id="chatId"
      :file="viewing"
      @close="viewing = null"
      @opened="editedOnComputer"
    />

    <MercbotStatusLine
      v-if="status"
      class="mb-timeline__item mb-timeline__item--turn"
      :status="status"
      :faces="statusFaces"
      :steps="statusSteps"
      :mood="statusMood"
      :stoppable="stoppable"
      @stop="emit('stop-work')"
    />
    <!-- The chat's computer, live while awake, under the line (D-187, D-197). -->
    <MercbotWorkingScreen v-if="status" :chat-id="chatId" @open="emit('open-computer', $event)" />
  </div>
</template>

<style scoped src="./MercbotTimeline.css"></style>
<style scoped src="./MercbotTimelineCards.css"></style>
<style scoped>
/* Suggested replies: Material 3 assist chips (32px, outlined, on a surface container) in the pills' type (.mb-set-pill),
   each inside a 44px touch target: the chip is drawn behind the button's words, which fill the whole target. */
.mb-suggestions {
  display: flex;
  flex-wrap: wrap;
  column-gap: 8px;
}

.mb-suggestions--speaker {
  padding-left: 30px;
}

.mb-suggestion {
  position: relative;
  isolation: isolate;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  max-width: 100%;
  padding: 0 16px;
  border: 0;
  background: none;
  font: inherit;
  font-size: 13px;
  text-align: start;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
}

.mb-suggestion::before {
  content: "";
  position: absolute;
  inset: 6px 0;
  z-index: -1;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 16px;
  background: rgb(var(--v-theme-surface-container-low));
}

.mb-suggestion:hover::before {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-suggestion:focus-visible {
  outline: none;
}

.mb-suggestion:focus-visible::before {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
</style>
