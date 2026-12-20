<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotAvatar from "@/components/mercbot/MercbotAvatar.vue";
import MercbotChatPanel from "@/components/mercbot/MercbotChatPanel.vue";
import MercbotMenu from "@/components/mercbot/MercbotMenu.vue";
import { chatsApi } from "@/components/mercbot/chatsApi.js";
import { botsApi } from "@/components/mercbot/botsApi.js";
import { saidByServer } from "@/components/mercbot/accountApi.js";
import { botFace, connectingBotName, leaderOf } from "@/components/mercbot/chatView.js";
import { useCardActions } from "@/components/mercbot/useCardActions.js";
import { useConnectApps } from "@/components/mercbot/useConnectApps.js";
import { useHomes } from "@/components/mercbot/homesApi.js";
import { useLiveView } from "@/components/mercbot/useLiveView.js";
import { openedOnce } from "@/components/mercbot/openedOnce.js";
import { pageMatchesMedia } from "@/browser.js";
import { appsApi, errorText } from "./appsApi.js";
import { GUEST_LIMIT, chipsFor, followChatNews, guestChoices, guestsOf, headLine, seesLine } from "./appBotChat.js";

// Opened only by a card that asks for them: the chat's computer, the connect card's explainer, and Connect apps.
const MercbotLiveView = defineAsyncComponent(() => import("@/components/mercbot/MercbotLiveView.vue"));
const MercbotConnectExplainer = defineAsyncComponent(() => import("@/components/mercbot/MercbotConnectExplainer.vue"));
const MercbotAppsModal = defineAsyncComponent(() => import("@/components/mercbot/MercbotAppsModal.vue"));

// An app's chat (D-147): the person's own chat with the app's bot, beside the app (a full screen on a phone). It is the
// shell's chat view (MercbotChatPanel) on that one chat, with the screen's suggested questions as chips that fill the
// message box, and every message sent with what's on the person's screen now (`snapshot`, appSnapshot.js). News of the
// chat (a reply, a job's message) comes on the home's event stream while it's open. Other bots brought into it (at most
// GUEST_LIMIT) show beside the app's bot in its header, each with its × to take it out, and its + brings another in.
const props = defineProps({
  slug: { type: String, required: true },
  // The app's bot: { name, color, shape }.
  bot: { type: Object, required: true },
  suggestions: { type: Array, default: () => [] },
  // What's on screen now, read as each message is sent; `{ shown: false }` without the screen's drawn words and lists.
  snapshot: { type: Function, required: true },
  me: { type: String, default: "" },
  width: { type: Number, default: 400 }
});
const emit = defineEmits(["close"]);

const chat = ref(null);
const messages = ref([]);
const draft = ref("");
const problem = ref("");
const hasOlder = ref(false);
// Older messages that didn't load: said at the chat's top, where they go, with Try again; what's shown stays.
const olderProblem = ref("");
const readingOlder = ref(false);
let cursor = null;
let stopNews = null;
// Replies come after the newest message the page has (chatsApi.reply), asked for again while the bot is still writing
// as the chat's news comes (its messages changed), or after 30 s at most without any (Speed pass: not every 1.5 s).
const REPLY_NEWS_WAIT_MS = 30 * 1000;
const REPLY_GIVE_UP_MS = 15 * 60 * 1000;

const numeric = (message) => /^\d+$/u.test(String(message.id));
/** Messages merged in by id, the server's in their order, the page's own still sending after them. */
function merge(list) {
  const byId = new Map(messages.value.map((message) => [message.id, message]));
  for (const message of list) byId.set(message.id, message);
  const all = [...byId.values()];
  messages.value = [...all.filter(numeric).sort((a, b) => Number(a.id) - Number(b.id)), ...all.filter((message) => !numeric(message))];
}
const drop = (id) => {
  messages.value = messages.value.filter((message) => message.id !== id);
};
const latestId = () => [...messages.value].reverse().find(numeric)?.id ?? null;

/** Read as it's seen, so the chats list doesn't show it unread. */
function markRead() {
  const last = latestId();
  if (chat.value && last) chatsApi.markRead(chat.value.id, last).catch(() => {});
}

async function catchUp() {
  if (!chat.value) return;
  const page = await chatsApi.messages(chat.value.id, cursor ? { since: cursor } : {});
  if (page.cursor) cursor = page.cursor;
  merge(page.messages);
  markRead();
  // A bot brought in or taken out (a card's yes, another device) is said in an event line: the header follows it.
  if (page.messages.some((message) => message.kind === "event")) await refreshChat();
}

/** The chat read again, for who is in it. */
async function refreshChat() {
  const asked = chat.value;
  const fresh = (await chatsApi.get(asked.id)).chat;
  if (chat.value !== asked) return;
  chat.value = fresh;
  // An older read than the events heard may still say a stopped bot works: a read only adds, never takes one out.
  steps.value = { ...stepsRead(fresh), ...steps.value };
}

// The bots working in the chat now, each with the step it names ("" for none), as the chat read when it opened and the
// home's events since say: the working line and the header show those, not always the app's bot, as a bot brought in
// may be the one answering, and the line stays while any of them works, whichever reply came back first (the owner,
// 10 Dec). Before any event, the chat's one bot is the one working while a reply is on its way.
const steps = ref({});
const workers = computed(() => Object.keys(steps.value));
const stepsRead = (read) => Object.fromEntries((read?.bots || []).filter((member) => member.working).map((member) => [String(member.botId), member.working.status || ""]));
// The chats with a reply of this page's own on its way, once per reply: the line stays until the last comes back.
const replying = ref([]);
const waiting = computed(() => replying.value.includes(chat.value?.id));
const status = computed(() => {
  if (workers.value.length === 1) return steps.value[workers.value[0]] || "Thinking it over";
  return workers.value.length || waiting.value ? "Thinking it over" : "";
});
const statusBots = computed(() => (chat.value?.bots || []).filter((member) => workers.value.includes(String(member.botId))).map(botFace));
const appBotWorking = computed(() => workers.value.includes(String(props.bot.id)) || (waiting.value && !workers.value.length && !guests.value.length));

// The other bots in the chat, beside the app's own, and the home's bots the + offers, read when it opens.
const guests = computed(() => guestsOf(chat.value, props.bot.id));
const homeBots = ref(null);
const choices = computed(() => guestChoices(chat.value, homeBots.value));
const memberProblem = ref("");
// A message the server wouldn't take says why over the chat, as the shell's chats do (useChatActions.js send); the
// message stays, Not sent, with Try again. So does a draft card's Send or Discard that didn't go through (settleDraft).
const sendProblem = ref("");
const changing = ref("");
async function loadChoices() {
  memberProblem.value = "";
  try {
    homeBots.value = (await botsApi.list()).bots;
  } catch (error) {
    memberProblem.value = errorText(error, "The home's bots didn't load. Try again.");
  }
}
/** A change to who is in the chat, then the chat read again; refused, the panel says why. */
async function changeMembers(key, change, fallback) {
  memberProblem.value = "";
  changing.value = key;
  try {
    await change();
    await refreshChat();
  } catch (error) {
    memberProblem.value = errorText(error, fallback);
  } finally {
    changing.value = "";
  }
}
// A bot taken out goes grey and does two backflips as it leaves (the owner, 9 Dec): it stays for the flips' time at least,
// none with reduced motion, where it only goes grey.
const LEAVING_MS = 900;
const flips = () => (pageMatchesMedia("(prefers-reduced-motion: no-preference)") ? new Promise((resolve) => setTimeout(resolve, LEAVING_MS)) : null);
const takeOut = (guest) => changeMembers(guest.botId, () => Promise.all([chatsApi.removeBot(chat.value.id, guest.botId), flips()]), `${guest.name} wasn't taken out. Try again.`);
const bringIn = (bot) => changeMembers("add", () => chatsApi.addMembers(chat.value.id, { bots: [bot.id] }), `${bot.name} wasn't brought in. Try again.`);

// A reply's wait for the chat's next news: each wakes as it comes, or as the chat closes.
const newsWaits = new Set();
const wakeNewsWaits = () => [...newsWaits].forEach((wake) => wake());
/** Resolves with the chat's next news, or after `ms` without any. */
function newsOrAfter(ms) {
  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      newsWaits.delete(wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    newsWaits.add(wake);
  });
}

function listen() {
  stopNews = followChatNews((chatId) => {
    if (chatId !== String(chat.value?.id)) return;
    catchUp().catch(() => {});
    wakeNewsWaits();
  }, ({ chatId, botId, working, status: step }) => {
    if (chatId !== String(chat.value?.id)) return;
    const { [botId]: was, ...others } = steps.value;
    steps.value = working ? { ...others, [botId]: step || was || "" } : others;
  });
}

// Closed (or moved to another app's chat) while it was opening, it follows nothing: a newer start, or none, wins.
let closed = false;
let starts = 0;
async function start() {
  const turn = ++starts;
  const current = () => !closed && turn === starts;
  problem.value = "";
  try {
    const { chat: made } = await appsApi.botChat(props.slug);
    if (!current()) return;
    const opened = (await chatsApi.get(made.id)).chat;
    if (!current()) return;
    chat.value = opened;
    steps.value = stepsRead(opened);
    const page = await chatsApi.messages(chat.value.id);
    if (!current()) return;
    cursor = page.cursor ?? null;
    hasOlder.value = Boolean(page.more);
    merge(page.messages);
    markRead();
    listen();
  } catch (error) {
    if (current()) problem.value = errorText(error, "The chat couldn't open. Try again.");
  }
}
start();
// What goes with the next message, said in a line over the box: read again as the person types and every moment, as
// the screen changes under it.
const sees = ref("");
const SEES_EVERY_MS = 1500;
const readSees = () => {
  // The line names the screen, its record and its forms: never the screen's drawn words, read from the page.
  sees.value = seesLine(props.snapshot({ shown: false }));
};
let seesTimer = null;
onMounted(() => {
  readSees();
  seesTimer = setInterval(readSees, SEES_EVERY_MS);
});
onBeforeUnmount(() => {
  // A computer the person still has, closed with the chat, goes back to its bot, as closing it does.
  closeLive();
  closed = true;
  stopNews?.();
  stopNews = null;
  wakeNewsWaits();
  clearInterval(seesTimer);
});

async function loadOlder() {
  const oldest = messages.value.find(numeric);
  const asked = chat.value;
  if (!asked || !oldest || readingOlder.value) return;
  olderProblem.value = "";
  readingOlder.value = true;
  let page;
  try {
    page = await chatsApi.messages(asked.id, { before: oldest.id });
  } catch (error) {
    if (chat.value === asked) olderProblem.value = errorText(error, "Older messages didn't load.");
    return;
  } finally {
    readingOlder.value = false;
  }
  if (chat.value !== asked) return;
  hasOlder.value = Boolean(page.more);
  merge(page.messages);
}

/** The bot's reply to the latest message, or (`afterCard`) to the card just answered, as the shell asks for it (D-204). */
async function reply(afterMessageId, { afterCard = false } = {}) {
  // Closed, or moved to another app's chat, meanwhile, it asks no more and shows nothing here: the reply is in its chat
  // when that opens again.
  const asked = chat.value;
  const gone = () => closed || chat.value !== asked;
  replying.value = [...replying.value, asked.id];
  try {
    let result = await chatsApi.reply(asked.id, afterMessageId, { afterCard });
    const giveUpAt = Date.now() + REPLY_GIVE_UP_MS;
    while (result.pending && Date.now() < giveUpAt) {
      await newsOrAfter(REPLY_NEWS_WAIT_MS);
      if (gone()) return;
      result = await chatsApi.reply(asked.id, afterMessageId, { afterCard });
    }
    if (gone()) return;
    merge(result.messages || []);
    markRead();
  } catch (error) {
    if (gone()) return;
    // Its Retry asks for the reply to the card again, when it was one (D-204). A reply the server refused says why (AI
    // not set up, the bot archived), as the shell's chats do (useChatWork.js).
    merge([{ id: `error-${Date.now()}`, kind: "error", role: "system", body: { text: saidByServer(error, "Couldn't get a reply.") }, ...(afterCard ? { afterCard } : {}) }]);
  } finally {
    const index = replying.value.indexOf(asked.id);
    replying.value = replying.value.filter((id, at) => at !== index);
  }
}

/**
 * A message sent with what's on screen now; the bot replies. Only into an open chat; closed, or moved to another app's
 * chat, while it went, it shows nothing here and asks no reply: the message is in its chat when that opens again.
 */
async function send(payload, retryOf = null) {
  const asked = chat.value;
  if (!asked) return;
  const gone = () => closed || chat.value !== asked;
  const pending = retryOf || { id: `pending-${Date.now()}`, kind: "text", role: "user", authorUserId: props.me, authorBotId: null, body: { text: payload.text } };
  merge([{ ...pending, pending: true, failed: false }]);
  sendProblem.value = "";
  let result;
  try {
    result = await chatsApi.send(asked.id, { ...payload, snapshot: props.snapshot(), clientId: pending.id });
  } catch (error) {
    if (gone()) return;
    merge([{ ...pending, payload, pending: false, failed: true }]);
    sendProblem.value = saidByServer(error, "Your message didn't send.");
    return;
  }
  if (gone()) return;
  drop(pending.id);
  merge(result.messages);
  await reply(result.messages.at(-1).id);
}

function retry(message) {
  if (message.kind === "error" && message.answer) {
    drop(message.id);
    return answer(message.answer);
  }
  if (message.kind === "error") {
    drop(message.id);
    reply(latestId(), { afterCard: Boolean(message.afterCard) });
  } else if (message.failed) {
    send(message.payload, message);
  }
}

/**
 * A question card answered, then the bot carries on. A card is answered once: pressed again before the server has the
 * first answer, nothing more is sent. An answer that didn't go through says so in a line under the card, in the server's
 * words, with Retry, which sends the same answer; the card stays open with what was picked.
 */
const answering = new Set();
async function answer(given) {
  const { message, selected, repository = null } = given;
  const asked = chat.value;
  if (!asked || answering.has(message.id)) return;
  answering.add(message.id);
  let result;
  try {
    result = await chatsApi.answer(asked.id, message.id, selected, repository);
  } catch (error) {
    if (chat.value === asked && !closed) {
      merge([{ id: `error-${Date.now()}`, kind: "error", role: "system", body: { text: errorText(error, "That answer didn't go through.") }, answer: given }]);
    }
    return;
  } finally {
    answering.delete(message.id);
  }
  if (chat.value !== asked) return;
  merge(result.messages);
  await reply(latestId(), { afterCard: true });
}

/**
 * Send or Discard on a draft card the bot wrote here, as the shell's chats settle one (useChatActions.js settleDraft):
 * the card shows the server's answer, and a Send the bot carries out gets its reply after the card. One that didn't go
 * through is ready to press again (`onFail`), the chat says why, and a Send that may have gone all the same is marked
 * `unsure`, as the server keeps it.
 */
async function settleDraft({ message, answer: given, onFail }) {
  const asked = chat.value;
  if (!asked) return onFail();
  sendProblem.value = "";
  let result;
  try {
    result = await chatsApi.settleDraft(asked.id, message.id, given);
  } catch (error) {
    if (chat.value !== asked || closed) return;
    if (error?.code === "bots_draft_send_unsure") merge([{ ...message, body: { ...message.body, unsure: true } }]);
    onFail();
    sendProblem.value = saidByServer(error, "That didn't go through. Try again.");
    return;
  }
  if (chat.value !== asked || closed) return;
  merge(result.messages);
  if (given.action === "send" && result.messages[0]?.body.status === "send") await reply(latestId(), { afterCard: true });
}

// The cards a bot shows to get the person's help do here what they do in the shell's chats (the owner, 20 Dec 2026), with
// the shell's own parts: a hand-over card's Take over opens the chat's computer in the person's control, its I'm done
// hands it back and the bot carries on (useLiveView.js); a secure form's answer goes to the server, never the bot
// (useCardActions.js); a connect card opens its explainer and Add account, and a sign-in that takes the tab comes back to
// this app with its chat open (?chat=1, useConnectApps.js); a request card's Cancel stops the request. What doesn't go
// through says why over the chat, as a message that didn't send does.
const reportFailure = (words) => {
  sendProblem.value = words;
};
const inThisChat = (chatId) => !closed && chat.value !== null && String(chatId) === String(chat.value.id);
const cardStore = {
  appendMessages(chatId, list) {
    if (inThisChat(chatId)) merge(list);
  },
  updateChat(fresh) {
    if (inThisChat(fresh.id)) chat.value = { ...chat.value, ...fresh };
  }
};
const cardWork = {
  // Teaching a bot, the one step that names its work this way, is the shell's alone.
  setWork() {},
  requestReply: async (chatId, { afterCard = false } = {}) => {
    if (inThisChat(chatId)) await reply(latestId(), { afterCard });
  }
};
const memberFace = (botId) => {
  const member = (chat.value?.bots || []).find((each) => String(each.botId) === String(botId));
  return member ? botFace(member) : null;
};
const { liveView, liveBot, openComputer, minimise: minimiseLive, restore: restoreLive, takeOver, takeOverFor, handBack, workOnFile, settleHandover, closeLive,
  peekCorner, movePeek } = useLiveView({
  store: cardStore,
  work: cardWork,
  chatBotFace: (_chatId, botId) => memberFace(botId),
  chatLeader: () => memberFace(leaderOf(chat.value)?.botId),
  reportFailure
});
const { answerSecureForm, cancelRequest } = useCardActions({ chatId: () => chat.value?.id ?? null, appendMessages: cardStore.appendMessages, requestReply: cardWork.requestReply, reportFailure });
const { appsOpen, appsAppId, explainerOpen, explainerPlugin, explainerBusy, explainerProblem, explainConnect, continueConnect } =
  useConnectApps({ reportFailure, currentChat: chat, links: false, chatAddress: () => "1" });
const explainerOpened = openedOnce(explainerOpen);
// The explainer's Add account step names the home the account will be (D-111): the homes, read once and shared, are
// read as it opens if nothing has read them yet.
const { current: currentHome, load: loadHomes } = useHomes();
const homeName = computed(() => currentHome.value?.name || "this home");
watch(explainerOpen, (open) => {
  if (open) loadHomes().catch(() => {});
});
const appsOpened = openedOnce(appsOpen);
// A Take over answers once the computer is the person's, or it was refused; `done` readies the card's button again.
const takeOverHere = ({ message, done }) => takeOverFor({ message, chatId: chat.value.id }).finally(done);

const columnWidth = computed(() => Math.max(240, props.width - 24));
// Only until the person first writes here, and while the box is empty: a chip fills it with the question, ready to change
// or send. Once they've written, the chips would only sit over the conversation (D-204).
const wrote = computed(() => messages.value.some((message) => message.role === "user"));
const chips = computed(() => (wrote.value ? [] : chipsFor(draft.value, props.suggestions)));
watch(draft, readSees);
watch(() => props.slug, () => {
  closeLive();
  stopNews?.();
  stopNews = null;
  chat.value = null;
  steps.value = {};
  wakeNewsWaits();
  messages.value = [];
  olderProblem.value = "";
  sendProblem.value = "";
  cursor = null;
  start();
});
</script>

<template>
  <section class="app-bot-chat" :aria-label="`Chat with ${bot.name}`">
    <header class="app-bot-chat__head">
      <MercbotAvatar :bot="bot" :size="28" :state="appBotWorking ? 'working' : 'idle'" />
      <div class="app-bot-chat__title">
        <span class="app-bot-chat__name">{{ bot.name }}</span>
        <span class="app-bot-chat__subtitle" :title="headLine(guests)">{{ headLine(guests) }}</span>
      </div>
      <div v-if="chat" class="app-bot-chat__guests">
        <span v-for="guest in guests" :key="guest.botId" class="app-bot-chat__guest" :title="guest.name">
          <span class="app-bot-chat__guest-face" :class="{ 'app-bot-chat__guest-face--leaving': changing === guest.botId }">
            <MercbotAvatar :bot="guest" :size="24" :state="workers.includes(String(guest.botId)) ? 'working' : 'idle'" />
          </span>
          <v-btn
            v-pending="changing === guest.botId"
            icon="$close"
            variant="text"
            size="x-small"
            :aria-label="`Take ${guest.name} out of this chat`"
            @click="takeOut(guest)"
          />
        </span>
        <MercbotMenu v-if="guests.length < GUEST_LIMIT" @update:model-value="(open) => open && loadChoices()">
          <template #activator="{ props: opener }">
            <v-btn v-bind="opener" v-pending="changing === 'add'" icon="$add" variant="text" size="small" aria-label="Bring another bot into this chat" />
          </template>
          <!-- A row that can't be chosen keeps Vuetify's disabled look, and the arrows still reach it (docs/ui-style.md, "Menus"). -->
          <template #default="{ menu }">
            <v-list v-bind="menu" density="compact">
              <v-list-item v-if="!homeBots" role="menuitem" aria-disabled="true" :tabindex="-1" class="v-list-item--disabled" title="Loading the home's bots…" />
              <v-list-item v-else-if="!choices.length" role="menuitem" aria-disabled="true" :tabindex="-1" class="v-list-item--disabled" title="No other bots to bring in" />
              <template v-else>
                <v-list-item v-for="choice in choices" :key="choice.id" role="menuitem" :title="choice.name" @click="bringIn(choice)">
                  <template #prepend><MercbotAvatar :bot="choice" :size="22" class="mr-3" /></template>
                </v-list-item>
              </template>
            </v-list>
          </template>
        </MercbotMenu>
      </div>
      <v-btn icon="$close" variant="text" size="small" :aria-label="`Close the chat with ${bot.name}`" @click="emit('close')" />
    </header>
    <!-- Older messages that didn't load: at the chat's top, where they'd have gone, over what's shown. -->
    <v-alert v-if="olderProblem && chat" type="error" variant="tonal" density="compact" class="ma-3 app-bot-chat__older" data-testid="app-bot-chat-older-problem">
      {{ olderProblem }}
      <template #append><v-btn v-pending="readingOlder" variant="text" size="small" @click="loadOlder">Try again</v-btn></template>
    </v-alert>
    <v-alert v-if="memberProblem" type="error" variant="tonal" density="compact" class="ma-3" closable @click:close="memberProblem = ''">
      {{ memberProblem }}
    </v-alert>
    <v-alert v-if="sendProblem && chat" type="error" variant="tonal" density="compact" class="ma-3" closable @click:close="sendProblem = ''">
      {{ sendProblem }}
    </v-alert>
    <v-alert v-if="problem" type="error" variant="tonal" density="compact" class="ma-3">
      {{ problem }}
      <template #append><v-btn variant="text" size="small" @click="start">Try again</v-btn></template>
    </v-alert>
    <!-- On its way, in the chat's shape (docs/ui-style.md, section 9): a few messages, then the message box. -->
    <div v-else-if="!chat" class="app-bot-chat__loading" aria-busy="true" :aria-label="`Opening the chat with ${bot.name}`">
      <v-skeleton-loader v-for="index in 3" :key="index" type="list-item-avatar-two-line" class="app-bot-chat__loading-message" />
      <div class="app-bot-chat__loading-composer" />
    </div>
    <div v-else class="app-bot-chat__body">
      <MercbotChatPanel
        v-model:draft="draft"
        bare
        :chat="chat"
        :messages="messages"
        :me="me"
        :status="status"
        :status-bots="statusBots"
        :status-steps="steps"
        :column-width="columnWidth"
        :has-older="hasOlder"
        :load-older="loadOlder"
        :find-older="async () => ({ count: 0, newest: null, oldest: null })"
        :load-through="async () => {}"
        :placeholder="`Ask ${bot.name} about this screen`"
        @send="send"
        @retry="retry"
        @answer="answer"
        @settle-draft="settleDraft"
        @take-over="takeOverHere"
        @settle-handover="settleHandover({ ...$event, chatId: chat.id })"
        @use-computer="workOnFile({ ...$event, chatId: chat.id })"
        @open-computer="openComputer({ ...$event, chatId: chat.id })"
        @secure-form="answerSecureForm"
        @connect="explainConnect"
        @cancel-request="cancelRequest"
      >
        <template #notice>
          <div v-if="chips.length" class="app-bot-chat__chips" role="group" aria-label="Suggested questions">
            <v-chip v-for="question in chips" :key="question" variant="tonal" color="primary" class="app-bot-chat__chip" @click="draft = question">{{ question }}</v-chip>
          </div>
          <p v-if="sees" class="app-bot-chat__sees mb-text-12 text-on-surface-variant">
            <v-icon icon="$visibility" size="14" aria-hidden="true" /> {{ sees }}
          </p>
        </template>
      </MercbotChatPanel>
    </div>
    <!-- The chat's computer, full over the app's page, or minimised (D-185) to a card at the chat's top. -->
    <MercbotLiveView
      v-if="liveView && chat"
      :key="liveView.chatId"
      :minimised="liveView.minimised"
      :corner="peekCorner"
      :bot="liveBot"
      :chat-id="liveView.chatId"
      :in-control="liveView.inControl"
      :archived="Boolean(chat.archivedAt)"
      :handover="Boolean(liveView.handover)"
      @failure="reportFailure('That didn\'t work. Try again.')"
      @close="closeLive"
      @minimise="minimiseLive"
      @move="movePeek"
      @restore="restoreLive"
      @take-over="takeOver({ chatId: liveView.chatId })"
      @hand-back="handBack()"
      @done="settleHandover({ message: liveView.handover, outcome: 'done' })"
    />
    <MercbotConnectExplainer
      v-if="explainerOpened"
      v-model="explainerOpen"
      :plugin="explainerPlugin"
      :bot-name="connectingBotName(chat)"
      :home-name="homeName"
      :busy="explainerBusy"
      :problem="explainerProblem"
      @continue="continueConnect"
    />
    <MercbotAppsModal v-if="appsOpened" v-model="appsOpen" :app-id="appsAppId" @failure="reportFailure('That didn\'t work. Try again.')" />
  </section>
</template>

<style scoped>
.app-bot-chat {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  background: rgb(var(--v-theme-background));
}
/* One 64px line, as the app's bar is: the bot, its name and the one-line subtitle, which ends in "…" before it wraps. */
.app-bot-chat__head {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  height: 64px;
  padding: 0 8px 0 16px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}
.app-bot-chat__title {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}
.app-bot-chat__name,
.app-bot-chat__guests {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.app-bot-chat__guest {
  display: inline-flex;
  align-items: center;
}
.app-bot-chat__guest-face {
  display: inline-flex;
}
.app-bot-chat__guest-face--leaving {
  filter: grayscale(1);
  opacity: 0.6;
  animation: app-bot-chat-backflips 900ms cubic-bezier(0.2, 0, 0, 1);
}
@keyframes app-bot-chat-backflips {
  to {
    transform: rotateX(-720deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .app-bot-chat__guest-face--leaving {
    animation: none;
  }
}
.app-bot-chat__subtitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-bot-chat__name {
  font-size: 15px;
  line-height: 20px;
  font-weight: 600;
}
.app-bot-chat__subtitle {
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-bot-chat__loading {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 8px 0 12px;
}
.app-bot-chat__loading-message {
  background: transparent;
}
/* The message box's place: the composer's pill (section 6), empty. */
.app-bot-chat__loading-composer {
  height: 44px;
  margin: auto 16px 0;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 22px;
  background: rgb(var(--v-theme-surface));
}
.app-bot-chat__older {
  flex: 0 0 auto;
}
.app-bot-chat__body {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
}
.app-bot-chat__sees {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  padding: 0 6px 6px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
/* The suggested questions are 32dp chips with 48dp targets (material-web), in one row that slides sideways, so the box
   keeps its place above the conversation (D-204). */
.app-bot-chat__chips {
  display: flex;
  flex-wrap: nowrap;
  column-gap: 8px;
  padding: 8px 4px 16px;
  overflow-x: auto;
  scrollbar-width: none;
}
.app-bot-chat__chip {
  flex: none;
}
.app-bot-chat__chip:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
</style>
