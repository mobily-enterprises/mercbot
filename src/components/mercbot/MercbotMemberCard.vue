<script setup>
import { computed, defineAsyncComponent, nextTick, ref, watch } from "vue";
import MercbotAppsSection from "../apps/MercbotAppsSection.vue";
import FileBrowser from "../files/FileBrowser.vue";
import { dayText } from "../templates/templatesApi.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotBotArchive from "./MercbotBotArchive.vue";
import MercbotBotMain from "./MercbotBotMain.vue";
import MercbotBotTone from "./MercbotBotTone.vue";
import MercbotChangeTemplateDialog from "./MercbotChangeTemplateDialog.vue";
import MercbotChatComputers from "./MercbotChatComputers.vue";
import { chatsApi } from "./chatsApi.js";
import { toChatRow } from "./chatDirectory.js";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotContextMenu from "./MercbotContextMenu.vue";
import MercbotGithubReposSection from "./MercbotGithubReposSection.vue";
import MercbotKnowledgeSection from "./MercbotKnowledgeSection.vue";
import MercbotNotesSection from "./MercbotNotesSection.vue";
import MercbotPageShare from "./MercbotPageShare.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotRoomsMemorySection from "./MercbotRoomsMemorySection.vue";
import MercbotSwitch from "./MercbotSwitch.vue";
import MercbotTemplateTag from "./MercbotTemplateTag.vue";
import { leftLine } from "./archiveBot.js";
import { chatTitle, detailsNews, isDirect, kindIcon, kindLabel, libraryNews } from "./chatView.js";
import extensions from "./extensions.js";
import { useBlocks } from "./useBlocks.js";
import { fileUrl } from "./filesApi.js";
import { shellPreferences } from "./shellPreferences.js";
import { useBotInstructions } from "./useBotInstructions.js";
import { itemAge, itemIcon, itemMeta, itemType, pageAccess, useBotLibrary } from "./useBotLibrary.js";
import { canSwitchRoutine, useBotRoutines } from "./useBotRoutines.js";

// A file or a view open on its own loads as it first opens, not with the page (Speed pass).
const MercbotFileViewer = defineAsyncComponent(() => import("./MercbotFileViewer.vue"));
const MercbotViewViewer = defineAsyncComponent(() => import("@/components/apps/MercbotViewViewer.vue"));

// A member's card (D3, plan 4.2), in the shell's Details: a person or a bot of the home, alike. A person: their face,
// name and role, [Message], and the chats you share. A bot: the same, with its editable name, its template and who made
// it, then its sections as tabs: Details (its Instructions, Tone, Knowledge, Notes, Rooms memory, apps, Routines and Archive), Files (the file browser at
// its own folder), Library (what it made in the chats you can open)
// and Computer (this chat's computer, which the chat's leader uses, D14, D16 and D-197; opened beside another chat,
// which of the chats you share it leads).
const props = defineProps({
  // { kind: "bot", bot } or { kind: "person", person }.
  member: { type: Object, required: true },
  // The direct chat's row when the card is shown for it, else null (a card opened beside the chat).
  chat: { type: Object, default: null },
  // The person's chat rows, for the chats you share.
  chats: { type: Array, default: () => [] },
  // The loaded messages of `chat`, whose cards of what the bot made its Library follows (chatView.js libraryNews).
  messages: { type: Array, default: () => [] },
  // The person looking.
  me: { type: String, default: "" },
  homeName: { type: String, default: "" },
  // Whether the person is one of the home's owners or admins.
  manages: { type: Boolean, default: false },
  // The bot's face's state, from the open chat.
  mood: { type: String, default: "idle" },
  // The team's bots, so the card shows a bot as the team has it now.
  allBots: { type: Array, default: () => [] },
  // The shell's count per chat's computer (by chat id), bumped when one changes, for MercbotChatComputers.
  computerNews: { type: Object, default: () => ({}) }
});
const emit = defineEmits([
  "message", "open-chat", "open-page", "changed", "rename", "archive-bot", "unarchive-bot", "edit-routine", "messages",
  "open-computer", "failure", "notify", "open-settings"
]);

const TABS = [
  { value: "details", title: "Details" },
  { value: "files", title: "Files" },
  { value: "library", title: "Library" },
  { value: "computer", title: "Computer" }
];
// The bot whose card this is, as the team lists it now, or null for a person.
const bot = computed(() => {
  if (props.member.kind !== "bot") return null;
  const id = String(props.member.bot.id);
  return props.allBots.find((entry) => String(entry.id) === id) || props.member.bot;
});
const person = computed(() => (props.member.kind === "person" ? props.member.person : null));
const isMe = computed(() => Boolean(person.value) && Boolean(props.me) && person.value.id === props.me);
// A person has no sections: nothing of a bot's is read for them.
const tab = computed(() => (bot.value ? shellPreferences.detailsTab : ""));
const NOBODY = Object.freeze({ id: "", name: "" });
const shown = () => bot.value || NOBODY;
// What may have changed its routines or instructions in the open chat (chatView.js detailsNews).
const news = () => detailsNews({ chat: props.chat, messages: props.messages });
const name = computed(() => bot.value?.name || person.value?.name || "");

// Blocking another person (D-227): asked first with what it does; unblocking at once.
const blocks = useBlocks();
const blockedHere = computed(() => Boolean(person.value) && blocks.isBlocked(person.value.id));
const askingBlock = ref(false);
async function blockPerson() {
  askingBlock.value = false;
  try {
    await blocks.block(person.value.id);
    emit("notify", `${name.value} is blocked`);
  } catch (error) {
    emit("failure", error);
  }
}
async function unblockPerson() {
  try {
    await blocks.unblock(person.value.id);
    emit("notify", `${name.value} is unblocked`);
  } catch (error) {
    emit("failure", error);
  }
}
const initialsOf = (text) => String(text || "?").split(/\s+/u).filter(Boolean).map((part) => part[0]).join("").slice(0, 2).toUpperCase();

/** The line under a member's name: a person's role; a bot's maker, or when it left. */
const line = computed(() => {
  if (person.value) return person.value.roleLabel;
  if (bot.value.archivedAt) return leftLine(bot.value);
  if (bot.value.madeBy && String(bot.value.madeBy) === String(props.me)) return "Bot · made by you";
  return bot.value.madeByName ? `Bot · made by ${bot.value.madeByName}` : "Bot";
});
// [Message] opens the chat with the member: never for yourself, a bot that has left, or the direct chat already open.
const canMessage = computed(() => {
  if (person.value) return !isMe.value && String(props.chat?.directPerson?.userId ?? "") !== person.value.id;
  if (bot.value.archivedAt) return false;
  return !(isDirect(props.chat) && String(props.chat.directBotId) === String(bot.value.id));
});

// The chats you share with the member, newest first: those of yours they're in. A chat you've hidden or archived shows
// only once you ask for them (the owner, 23 Nov: "If a chat is hidden, do NOT show it in chats you share"; "have a
// button that will LOAD all of the archived ones"). Asked, the server reads only those the member is in, a page at a
// time (`chatsApi.sharedTuckedAway`), which go below the others, with "Show more" while there are more.
const tuckedAway = (entry) => Boolean(entry.archivedAt || entry.hidden || entry.place?.hidden);
const tucked = ref({ asked: false, loading: false, chats: [], next: null });
const memberKey = () => `${props.member.kind}:${props.member.bot?.id ?? props.member.person?.id}`;
async function showTuckedAway() {
  // A press while a page is read sends nothing more: the button stays pressable (and keeps its focus) but says it reads.
  if (tucked.value.loading) return;
  const key = memberKey();
  const after = tucked.value.next;
  tucked.value = { ...tucked.value, asked: true, loading: true };
  const shared = bot.value ? { withBot: String(bot.value.id) } : { withPerson: String(person.value.id) };
  try {
    const answer = await chatsApi.sharedTuckedAway({ ...shared, after });
    if (key !== memberKey()) return;
    tucked.value = { asked: true, loading: false, chats: [...tucked.value.chats, ...answer.chats.map(toChatRow)], next: answer.next ?? null };
  } catch (error) {
    if (key !== memberKey()) return;
    tucked.value = { ...tucked.value, asked: Boolean(tucked.value.chats.length), loading: false };
    emit("failure", error);
  }
}
const sharedChats = computed(() => {
  if (isMe.value) return [];
  const has = bot.value
    ? (entry) => (entry.bots || []).some((member) => String(member.botId) === String(bot.value.id))
    : (entry) => (entry.people || []).some((member) => String(member.userId) === String(person.value.id));
  return props.chats
    .filter((entry) => !tuckedAway(entry) && has(entry))
    .sort((a, b) => String(b.lastActivityAt || "").localeCompare(String(a.lastActivityAt || "")));
});
// The hidden and archived ones read so far, below the others.
const tuckedChats = computed(() => (isMe.value ? [] : tucked.value.chats));
const allChatsShown = ref(false);
const chatsShown = computed(() => [...(allChatsShown.value ? sharedChats.value : sharedChats.value.slice(0, 5)), ...tuckedChats.value]);
const nameOfChat = (entry) => chatTitle(entry, props.me);
// Whether the bot leads a chat (D-197): it uses the chat's computer and runs its routines.
const leadsIn = (entry) => Boolean(bot.value) && String(entry?.leaderBotId ?? "") === String(bot.value.id);

// Inline editing of a bot's name, for its maker and the home's owners and admins: Enter or leaving the field saves,
// Escape cancels.
const canRename = computed(() => Boolean(bot.value) && Boolean(bot.value.canArchive || props.manages));
const editing = ref(false);
const editValue = ref("");
const editInput = ref(null);

async function startEdit() {
  if (!canRename.value) return;
  editing.value = true;
  editValue.value = bot.value.name;
  await nextTick();
  editInput.value?.focus();
  editInput.value?.select();
}

function commitEdit() {
  if (!editing.value) return;
  editing.value = false;
  const value = editValue.value.trim();
  if (value && value !== bot.value?.name) emit("rename", value);
}

function onEditKeydown(event) {
  if (event.key === "Enter") {
    event.preventDefault();
    commitEdit();
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    editing.value = false;
  }
}

watch(memberKey, () => {
  editing.value = false;
  allChatsShown.value = false;
  tucked.value = { asked: false, loading: false, chats: [], next: null };
});

// Its Library (R11): what it made in the chats the person can open; a page opens in place of the chat (D-74).
const { libraryItems, libraryLoaded, libraryProblem, libraryOlder, loadLibrary, expandedDays, openItem, libraryGroups, sharingItem, pendingDelete, itemMenu, openItemMenu, deletePage } =
  useBotLibrary({
    bot: shown,
    tab,
    activity: () => libraryNews({ chat: props.chat, messages: props.messages, botId: String(shown().id) }),
    onFailure: (error) => emit("failure", error),
    onMessages: (changed) => emit("messages", changed)
  });
// A picture whose thumbnail didn't load shows a picture's icon in its square, never a blank one. Keyed by its path.
const failedThumbs = ref({});
const thumbFailed = (path) => { failedThumbs.value = { ...failedThumbs.value, [path]: true }; };
// Its address: "" inside a phone app until its signed link comes (serverAddress.js), when the icon shows meanwhile.
const thumbOf = (item) => fileUrl(String(bot.value.id), item.path, { download: false, chat: itemChatId(item) });
const madeAt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
// The chat a Library entry was made in: as it names it, else the person's row of it, else the open chat.
const itemChatId = (item) => {
  const id = item.chatId ?? props.chat?.id ?? null;
  return id == null ? null : String(id);
};
// A Library entry names its chat by id (B's botLibrary.js); its name is the person's chat list's.
function itemChatName(item) {
  const known = props.chats.find((entry) => String(entry.id) === String(itemChatId(item))) || (props.chat && !item.chatId ? props.chat : null);
  return known ? nameOfChat(known) : "";
}
const accessOf = (item) => pageAccess(item.path, { chatName: itemChatName(item), homeName: props.homeName });
const sharingOpen = computed({ get: () => Boolean(sharingItem.value), set: (value) => { if (!value) sharingItem.value = null; } });
watch(openItem, (item) => {
  if (item?.kind !== "page") return;
  openItem.value = null;
  emit("open-page", { path: item.path, botId: String(bot.value.id), chatId: itemChatId(item) });
});

// Its routines: in this chat, or, beside another chat, in every chat the person can open, each naming its chat.
const { routines, routinesLoaded, toggleRoutine, highlightedRoutineId, routineMenu, pendingRoutineDelete, openRoutineMenu, deleteRoutine } =
  useBotRoutines({
    bot: shown,
    chat: () => props.chat,
    tab,
    news,
    onEdit: (routine) => emit("edit-routine", routine),
    onFailure: (error) => emit("failure", error),
    onNotify: (message, action) => emit("notify", message, action)
  });
// Each Delete question keeps the name it asks about while it closes, never "Delete undefined?".
const asking = ref({ routine: "", page: "" });
watch(pendingRoutineDelete, (routine) => {
  if (routine) asking.value = { ...asking.value, routine: routine.name };
}, { flush: "sync" });
watch(pendingDelete, (item) => {
  if (item) asking.value = { ...asking.value, page: item.name };
}, { flush: "sync" });
// Settings' Recurring tasks, showing this bot's: what each of its routines costs.
const openRecurringTasks = () => emit("open-settings", { section: "recurring-tasks", bot: String(bot.value.id) });
const routineLine = (routine) => {
  const when = routine.enabled ? routine.schedule : "Paused";
  return props.chat || !routine.chatTitle ? when : `${when} · ${routine.chatTitle}`;
};

// Its Instructions (D-98): the template it points at, read-only, and its own additions, which its maker and the home's
// owners and admins edit here; they also change its template.
const {
  instructions, instructionsProblem, loadInstructions, editingAdditions, additionsDraft, savingAdditions, additionsProblem, additionsBox, additionsChanged,
  editAdditions, cancelAdditions, saveAdditions, askingDiscard, escapeAdditions, keepEditing
} = useBotInstructions({
  bot: shown,
  tab,
  activity: news,
  onSaved: (changed) => {
    emit("changed", changed);
    emit("notify", "Additions saved");
  },
  onFailure: (error) => emit("failure", error)
});
const template = computed(() => instructions.value?.template || null);
// "a" or "an" before a template's tag.
const articleFor = (tag) => (/^[aeiou]/u.test(tag || "") ? "an" : "a");
const article = computed(() => articleFor(bot.value?.template?.tag));
const templateSource = computed(() => {
  if (!template.value) return "";
  if (template.value.source === "home") return "Your home's template";
  return `Mercbot's library${template.value.tested ? ` · Tested ${dayText(template.value.tested)}` : ""}`;
});
const changedLine = computed(() => {
  const changed = template.value?.changed;
  return changed ? `Changed ${dayText(String(changed.date).slice(0, 10))}: ${changed.text}` : "";
});
// Long instructions show their first lines until opened out.
const allShown = ref(false);
const longTemplate = computed(() => (template.value?.instructions || "").length > 420 || (template.value?.instructions || "").split("\n").length > 7);
const additionsHint = "Rules for this bot alone, on top of its template: how you like things done and what to avoid. It reads these before every reply.";
const additionsNote = computed(() =>
  instructions.value && !instructions.value.canChange ? `The person who made ${bot.value?.name} and the home's owners and admins change these.` : "");
const changeOpen = ref(false);
function templateChanged(changed) {
  emit("changed", changed);
  emit("notify", `${changed.name} is now ${articleFor(changed.template?.tag)} ${changed.template?.tag || ""} bot`);
  allShown.value = false;
  loadInstructions();
}
// Its tag in the header opens its Instructions: the Details tab, scrolled to them.
const instructionsSection = ref(null);
async function openInstructions() {
  shellPreferences.detailsTab = "details";
  await nextTick();
  instructionsSection.value?.scrollIntoView({ block: "start" });
  instructionsSection.value?.focus({ preventScroll: true });
}
</script>

<template>
  <section class="mb-card" :aria-label="`${name}'s card`">
    <!-- What a copy built on Mercbot adds for a bot (extensions.js). -->
    <div v-if="bot && extensions.botActions.length" class="mb-card__top">
      <component :is="action.component" v-for="(action, at) in extensions.botActions" :key="at" :bot="bot" />
    </div>
    <!-- And for another person, never on the person's own card (extensions.js personActions, D-226). -->
    <div v-else-if="person && !isMe && extensions.personActions.length" class="mb-card__top">
      <component :is="action.component" v-for="(action, at) in extensions.personActions" :key="at" :person="person" />
    </div>

    <div class="mb-card__head">
      <div class="mb-card__face">
        <MercbotAvatar v-if="bot" :bot="bot" :size="58" :state="mood" />
        <span v-else class="mb-card__initials" aria-hidden="true">{{ initialsOf(person.name) }}</span>
      </div>
      <v-text-field
        v-if="editing"
        ref="editInput"
        v-model="editValue"
        class="mb-card__field"
        aria-label="Bot name"
        maxlength="80"
        @keydown="onEditKeydown"
        @blur="commitEdit"
        variant="outlined" density="compact" hide-details
      />
      <button v-else-if="canRename" type="button" class="mb-card__name mb-card__name--edit" :aria-label="`Rename ${bot.name}`" @click="startEdit">
        {{ bot.name }}
      </button>
      <h2 v-else class="mb-card__name">{{ name }}<span v-if="isMe" class="mb-card__you"> (you)</span></h2>
      <MercbotTemplateTag v-if="bot" :bot="bot" size="medium" action class="mb-card__tag" @open="openInstructions" />
      <p class="mb-card__line">{{ line }}</p>
      <MercbotPill
        v-if="canMessage"
        tone="dark"
        class="mb-card__message"
        :aria-label="`Message ${name}`"
        @click="emit('message', bot ? { kind: 'bot', bot } : { kind: 'person', person })"
      >
        <v-icon icon="$sms" size="16" /> Message
      </MercbotPill>
      <v-btn
        v-if="person && !isMe"
        variant="text"
        size="small"
        class="mb-card__block"
        @click="blockedHere ? unblockPerson() : (askingBlock = true)"
      >
        {{ blockedHere ? "Unblock" : "Block" }}
      </v-btn>
    </div>
    <MercbotConfirmDialog
      v-if="person && !isMe"
      v-model="askingBlock"
      :title="`Block ${name}?`"
      text="Their messages are hidden from you, they can't message you directly, and their @mentions don't notify you. They aren't told. You can still both be in the same rooms, and you can unblock them here or in Settings."
      confirm-label="Block"
      :danger="false"
      @confirm="blockPerson"
    />

    <!-- The person's own card: what others see of them, and where to change it, in place of the chats they share. -->
    <section v-if="isMe" class="mb-card__shared" aria-labelledby="mb-card-own-title">
      <p id="mb-card-own-title" class="mb-card__section">Your account</p>
      <p class="mb-card__quiet">Everyone in {{ homeName }} sees you by this name and picture, with your role.</p>
      <button type="button" class="mb-card__more" @click="emit('open-settings', 'general')">Change your name, picture and settings</button>
    </section>
    <section v-else class="mb-card__shared" aria-labelledby="mb-card-shared-title">
      <p id="mb-card-shared-title" class="mb-card__section">Chats you share</p>
      <p v-if="!chatsShown.length" class="mb-card__quiet">No chats with {{ name }} yet.</p>
      <ul v-else class="mb-card__chats">
        <li v-for="entry in chatsShown" :key="entry.id">
          <button type="button" class="mb-card__chat" :aria-label="`${nameOfChat(entry)}, ${kindLabel(entry)}`" @click="emit('open-chat', entry.id)">
            <v-icon :icon="kindIcon(entry)" size="16" />
            <span class="mb-card__chat-name">{{ nameOfChat(entry) }}</span>
            <span v-if="chat && String(entry.id) === String(chat.id)" class="mb-card__quiet">This chat</span>
          </button>
        </li>
      </ul>
      <button v-if="sharedChats.length > 5" type="button" class="mb-card__more" @click="allChatsShown = !allChatsShown">
        {{ allChatsShown ? "Show fewer" : `Show all ${sharedChats.length}` }}
      </button>
      <p v-if="tucked.asked && !tucked.loading && !tucked.chats.length && !tucked.next" class="mb-card__quiet" role="status">
        No hidden or archived chats with {{ name }}.
      </p>
      <button v-if="!tucked.asked || tucked.next || tucked.loading" type="button" class="mb-card__more" :aria-busy="tucked.loading ? 'true' : undefined" @click="showTuckedAway">
        {{ tucked.loading ? "Loading…" : tucked.asked ? "Show more" : "Show hidden and archived" }}
      </button>
    </section>

    <template v-if="bot">
      <div class="mb-card__tabs">
        <v-tabs
          :model-value="tab"
          density="compact"
          class="mb-tabs"
          :aria-label="`${bot.name}'s sections`"
          @update:model-value="(value) => { shellPreferences.detailsTab = value; }"
        >
          <v-tab v-for="entry in TABS" :key="entry.value" :value="entry.value">{{ entry.title }}</v-tab>
        </v-tabs>
      </div>

      <div class="mb-card__content" role="tabpanel">
        <template v-if="tab === 'details'">
          <!-- Its Instructions (D-98): one sentence, its template read-only, its own additions. First, as what it is. Their
               shape while they're read; a read that failed said in place, with Try again. -->
          <section
            ref="instructionsSection"
            class="mb-instructions-section"
            tabindex="-1"
            aria-labelledby="mb-instructions-title"
            :aria-busy="instructions || instructionsProblem ? undefined : 'true'"
          >
            <p id="mb-instructions-title" class="mb-card__section mb-instructions__label">Instructions</p>
            <v-alert v-if="!instructions && instructionsProblem" type="error" variant="tonal" density="compact" class="mb-instructions__failed">
              {{ instructionsProblem }}
              <template #append><v-btn variant="text" size="small" @click="loadInstructions">Try again</v-btn></template>
            </v-alert>
            <v-skeleton-loader v-else-if="!instructions" type="sentences, paragraph" class="mb-instructions__loading" aria-hidden="true" />
            <template v-else>
              <p v-if="template" class="mb-instructions__sentence">
                This bot is {{ article }} <MercbotTemplateTag :bot="{ ...bot, hasAdditions: false }" :tooltip="false" named /> bot{{
                  instructions.additions ? ", plus its own additions." : ", with nothing added yet." }}
              </p>
              <p v-else class="mb-instructions__sentence">This bot has no template yet.</p>

              <div v-if="template" class="mb-instructions__template">
                <div class="mb-instructions__box-head">
                  <span class="mb-instructions__box-title">Template <span class="mb-instructions__tag">{{ template.tag }}</span></span>
                  <v-icon icon="$lock" size="14" class="mb-instructions__lock" />
                  <span class="d-sr-only">Read-only: the bot never changes it</span>
                </div>
                <p class="mb-instructions__source">
                  <v-icon v-if="template.source === 'library'" icon="$cloud" size="12" class="mb-instructions__cloud" />
                  <v-icon v-else icon="$home" size="13" />
                  {{ templateSource }}
                </p>
                <p v-if="changedLine" class="mb-instructions__changed">{{ changedLine }}</p>
                <p class="mb-instructions__text" :class="{ 'mb-instructions__text--clamped': longTemplate && !allShown }">{{ template.instructions }}</p>
                <button v-if="longTemplate" type="button" class="mb-instructions__more" @click="allShown = !allShown">
                  {{ allShown ? "Show less" : "Show all" }}
                </button>
                <p v-if="template.skills.length" class="mb-instructions__skills">
                  Skills: {{ template.skills.map((skill) => skill.name).join(", ") }}
                </p>
                <div v-if="instructions.canChange" class="mb-instructions__actions">
                  <MercbotPill @click="changeOpen = true">
                    <v-icon icon="$swapHoriz" size="16" /> Change template
                  </MercbotPill>
                </div>
              </div>
              <div v-else-if="instructions.canChange" class="mb-instructions__actions mb-instructions__actions--start">
                <MercbotPill @click="changeOpen = true">Choose a template</MercbotPill>
              </div>

              <p class="mb-instructions__box-label">Template Additions · only this bot</p>
              <div v-if="editingAdditions" class="mb-instructions">
                <v-textarea
                  ref="additionsBox"
                  v-model="additionsDraft"
                  class="mb-instructions__box"
                  aria-label="Additions"
                  rows="8"
                  :placeholder="additionsHint"
                  :readonly="savingAdditions"
                  @keydown.esc.stop.prevent="escapeAdditions"
                  variant="outlined" density="comfortable" hide-details="auto"
                />
                <p v-if="additionsProblem" class="mb-instructions__problem" role="alert">{{ additionsProblem }}</p>
                <div v-if="askingDiscard" class="mb-instructions__actions" role="alert">
                  <span class="mb-card__note">Discard what you typed?</span>
                  <MercbotPill @click="keepEditing">Keep editing</MercbotPill>
                  <MercbotPill tone="dark" @click="cancelAdditions">Discard</MercbotPill>
                </div>
                <div v-else class="mb-instructions__actions">
                  <MercbotPill :disabled="savingAdditions" @click="cancelAdditions">Cancel</MercbotPill>
                  <MercbotPill
                    tone="dark"
                    :disabled="!additionsChanged && !savingAdditions"
                    :aria-disabled="savingAdditions ? 'true' : undefined"
                    @click="saveAdditions"
                  >
                    {{ savingAdditions ? "Saving…" : "Save additions" }}
                  </MercbotPill>
                </div>
              </div>
              <button
                v-else
                type="button"
                class="mb-card__box mb-instructions__shown"
                :aria-label="instructions.canChange ? 'Edit additions' : 'Additions'"
                :disabled="!instructions.canChange"
                @click="editAdditions"
              >
                <span v-if="instructions.additions" class="mb-instructions__text mb-instructions__text--clamped">{{ instructions.additions }}</span>
                <span v-else class="mb-card__description">Nothing added. Tweaks here apply only to this bot.</span>
              </button>
              <p v-if="additionsNote && !editingAdditions" class="mb-card__note">{{ additionsNote }}</p>
            </template>
          </section>
          <MercbotChangeTemplateDialog
            v-model="changeOpen"
            :bot="bot"
            :additions="instructions?.additions || ''"
            @changed="templateChanged"
          />
          <!-- How it talks: the home's tone, or its own (owners choose). -->
          <MercbotBotTone :bot="bot" @changed="emit('changed', $event)" @notify="emit('notify', $event)" />
          <!-- What it knows (D-107), next to what it's told: text and files, always in mind or searched first. -->
          <MercbotKnowledgeSection :bot="bot" :tab="tab" @failure="emit('failure', $event)" />
          <!-- What it noted while it worked (D-305), in the chats the person can open, each removed by its maker or the
               home's owners and admins. -->
          <MercbotNotesSection :bot="bot" :tab="tab" @failure="emit('failure', $event)" />
          <!-- Its rooms memory of the home's public rooms, and a link to the home's common knowledge in Settings (D-113). -->
          <MercbotRoomsMemorySection :bot="bot" :tab="tab" @failure="emit('failure', $event)" @open-settings="emit('open-settings', $event)" />
          <!-- The GitHub repositories the person let it use in its commands (D-128), each with Remove. -->
          <MercbotGithubReposSection :bot="bot" :tab="tab" @failure="emit('failure', $event)" />
          <MercbotAppsSection :bot="bot" @failure="emit('failure', $event)" />

          <template v-if="routinesLoaded && routines.length">
            <p class="mb-card__section">Routines</p>
            <div class="mb-routines">
              <div
                v-for="routine in routines"
                :key="routine.id"
                class="mb-routine"
                :class="{ 'mb-routine--highlighted': highlightedRoutineId === routine.id }"
                @click="highlightedRoutineId = routine.id"
                @contextmenu.prevent="openRoutineMenu($event, routine)"
              >
                <span class="mb-routine__text">
                  <span class="mb-routine__name">{{ routine.name }}</span>
                  <span class="mb-routine__schedule">{{ routineLine(routine) }}</span>
                </span>
                <MercbotSwitch
                  :model-value="routine.enabled"
                  :label="`${routine.name} on or off`"
                  :disabled="!canSwitchRoutine(routine)"
                  :title="canSwitchRoutine(routine) ? undefined : 'Only the person who set it up can resume it.'"
                  @click.stop
                  @update:model-value="toggleRoutine(routine)"
                />
                <!-- Its menu (Pause or Resume, Edit, Delete) by touch and keyboard too, as a Library entry's is. -->
                <button
                  type="button"
                  class="mb-routine__more"
                  :aria-label="`More for ${routine.name}`"
                  aria-haspopup="menu"
                  :aria-expanded="routineMenu.open && highlightedRoutineId === routine.id"
                  @click.stop="openRoutineMenu($event, routine)"
                >
                  <v-icon icon="$moreHoriz" size="16" />
                </button>
              </div>
            </div>
            <button type="button" class="mb-routines__all" data-recurring-tasks @click="openRecurringTasks">
              All of {{ bot.name }}'s recurring tasks, with what they cost →
            </button>
            <MercbotContextMenu v-model="routineMenu.open" :target="routineMenu.target" :items="routineMenu.items" />
            <MercbotConfirmDialog
              :model-value="Boolean(pendingRoutineDelete)"
              :title="`Delete ${asking.routine}?`"
              text="Deleting it stops all future runs. This can't be undone."
              @update:model-value="pendingRoutineDelete = null"
              @confirm="deleteRoutine"
            />
          </template>
          <!-- No routines: no section (ask the bot in a chat to set one up). -->
          <!-- Whether it's the home's main bot or Builder, chosen in Settings (D-119). -->
          <MercbotBotMain :bot="bot" :manages="manages" @open-settings="emit('open-settings', $event)" />
          <!-- Leaving the home, and coming back (D-108). -->
          <MercbotBotArchive :bot="bot" @archive="emit('archive-bot', bot)" @unarchive="emit('unarchive-bot', bot)" />
        </template>

        <!-- Its files (R6): the file browser opened at its own folder, with this chat's (when opened from one), Home
             files and every other place beside it. -->
        <FileBrowser
          v-else-if="tab === 'files'"
          :key="`${bot.id}:${chat?.id || ''}`"
          :bot-id="String(bot.id)"
          :chat="chat"
          :refresh-key="chat?.lastActivityAt || 0"
        />

        <template v-else-if="tab === 'library'">
          <div v-if="libraryItems.length" class="mb-library">
            <section v-for="group in libraryGroups" :key="group.label" class="mb-library__group">
              <p class="mb-library__day">{{ group.label }}</p>
              <!-- A day's things are a list named by the day, each row one of them. Hovering a row shows its card above it. -->
              <div role="list" :aria-label="group.label">
                <v-tooltip v-for="item in group.shown" :key="item.path" location="top start" :offset="2" :open-delay="450" content-class="mb-hover-card">
                  <template #activator="{ props: cardProps }">
                    <div v-bind="cardProps" class="mb-library__row" role="listitem" @contextmenu.prevent="openItemMenu($event, item)">
                      <button type="button" class="mb-library__open" :aria-label="`Open ${item.name}`" @click="openItem = item">
                        <img
                          v-if="item.kind === 'picture' && !failedThumbs[item.path] && thumbOf(item)"
                          class="mb-library__icon mb-library__thumb"
                          :src="thumbOf(item)"
                          alt=""
                          @error="thumbFailed(item.path)"
                        >
                        <span v-else class="mb-library__icon"><v-icon :icon="itemIcon(item)" size="18" /></span>
                        <span class="mb-library__text">
                          <span class="mb-library__name">{{ item.name }}</span>
                          <span class="mb-library__meta">{{ itemMeta(item) }}</span>
                        </span>
                        <v-icon v-if="item.pinned" icon="$keepFilled" size="14" class="mb-library__pin" />
                        <span class="mb-library__age">{{ itemAge(item.createdAt) }}</span>
                      </button>
                      <button
                        type="button"
                        class="mb-library__more"
                        :aria-label="`More for ${item.name}`"
                        aria-haspopup="menu"
                        :aria-expanded="itemMenu.open && itemMenu.path === item.path"
                        @click="openItemMenu($event, item)"
                      >
                        <v-icon icon="$moreHoriz" size="16" />
                      </button>
                    </div>
                  </template>
                  <span class="mb-hover-card__type">{{ itemType(item) }}</span>
                  <span class="mb-hover-card__title">{{ item.name }}</span>
                  <span class="mb-hover-card__line"><MercbotAvatar :bot="bot" :size="16" still />{{ bot.name }}</span>
                  <span class="mb-hover-card__line">{{ madeAt.format(new Date(item.createdAt)) }}</span>
                  <span v-if="item.kind === 'page'" class="mb-hover-card__line"><v-icon :icon="accessOf(item).icon" size="14" />{{ accessOf(item).title }}</span>
                </v-tooltip>
              </div>
              <button v-if="group.more" type="button" class="mb-library__show-more" @click="expandedDays = new Set([...expandedDays, group.label])">Show more</button>
            </section>
            <!-- The server lists the newest things and every pinned one (botLibrary.js): older ones left out are said, never
                 shown as all it made. -->
            <p v-if="libraryOlder" class="mb-card__quiet" data-library-older>
              Only {{ bot.name }}'s newest things and every pinned one are listed here. Older ones are still in the files of the
              chats they were made in.
            </p>
          </div>
          <v-alert v-else-if="libraryProblem" type="error" variant="tonal" density="compact">
            {{ libraryProblem }}
            <template #append><v-btn variant="text" size="small" @click="loadLibrary">Try again</v-btn></template>
          </v-alert>
          <div v-else-if="!libraryLoaded" aria-busy="true">
            <v-skeleton-loader type="list-item-avatar-two-line@3" aria-hidden="true" />
          </div>
          <p v-else class="mb-card__empty">
            Anything {{ bot.name }} makes in the chats you can open, like pages, files and apps, will be kept here.
          </p>
          <MercbotContextMenu v-model="itemMenu.open" :target="itemMenu.target" :items="itemMenu.items" />
          <MercbotPageShare
            v-if="sharingItem"
            v-model="sharingOpen"
            :bot-id="String(bot.id)"
            :path="sharingItem.path"
            :title="sharingItem.name"
            :chat-id="itemChatId(sharingItem)"
            :home-name="homeName"
            @copied="emit('notify', $event)"
            @failure="emit('failure', $event)"
          />
          <MercbotConfirmDialog
            :model-value="Boolean(pendingDelete)"
            :title="`Delete “${asking.page}”?`"
            text="The page is deleted for good, with its ticks. Its cards in the chat stay, marked deleted. This can't be undone."
            @update:model-value="pendingDelete = null"
            @confirm="deletePage"
          />
          <MercbotViewViewer v-if="openItem?.kind === 'view'" :slug="openItem.path" :title="openItem.name" @close="openItem = null" />
          <MercbotFileViewer
            v-else-if="openItem"
            :bot-id="String(bot.id)"
            :chat-id="itemChatId(openItem)"
            :file="{ path: openItem.path, name: ['chart', 'picture'].includes(openItem.kind) ? `${openItem.name}.png` : openItem.name }"
            @close="openItem = null"
          />
        </template>

        <!-- This chat's computer (D14, D16, D-197): MercbotChatComputers shows it, labelled, with what's signed in. -->
        <template v-else-if="chat">
          <p v-if="leadsIn(chat)" class="mb-card__plain">{{ bot.name }} leads this chat and uses its computer.</p>
          <MercbotChatComputers
            :chat="chat"
            :me="me"
            :home-name="homeName"
            :manages="manages"
            :computer-news="computerNews"
            @open-live="emit('open-computer', $event)"
            @failure="emit('failure', $event)"
          />
        </template>
        <section v-else class="mb-card__computers" aria-label="Computer">
          <p class="mb-card__plain">Each chat has one computer, which the bot that leads it uses. Open one from that chat's details.</p>
          <p class="mb-card__section">Chats you share</p>
          <p v-if="!sharedChats.length && !tuckedChats.length" class="mb-card__quiet">No chats with {{ bot.name }} yet.</p>
          <ul v-else class="mb-card__chats">
            <li v-for="entry in [...sharedChats, ...tuckedChats]" :key="entry.id" class="mb-card__chat mb-card__chat--row">
              <v-icon :icon="kindIcon(entry)" size="16" />
              <span class="mb-card__chat-name">{{ nameOfChat(entry) }}<span class="mb-card__kind"> · {{ kindLabel(entry) }}<template v-if="leadsIn(entry)"> · {{ bot.name }} leads it</template></span></span>
              <MercbotPill :aria-label="`Open ${nameOfChat(entry)}`" @click="emit('open-chat', entry.id)">Open</MercbotPill>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </section>
</template>

<style scoped src="./MercbotMemberCard.css"></style>
<style scoped src="./MercbotDetailsInstructions.css"></style>
