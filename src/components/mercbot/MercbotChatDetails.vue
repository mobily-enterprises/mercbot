<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { AWAKE_MINUTES } from "@local/bots/shared/awake";
import FileBrowser from "../files/FileBrowser.vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotChatAvatar from "./MercbotChatAvatar.vue";
import MercbotChatComputers from "./MercbotChatComputers.vue";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotRecurringTaskRow from "./MercbotRecurringTaskRow.vue";
import MercbotSwitch from "./MercbotSwitch.vue";
import { QUESTION_COMMANDS, chatQuestion, chatRights, chatWord, leaveLabel } from "./chatMenus.js";
import { botFace, chatTitle, kindIcon, kindLabel, kindMeaning, leaderOf } from "./chatView.js";
import { chatsApi } from "./chatsApi.js";
import { routineTask } from "./recurringTaskActions.js";
import { shellPreferences } from "./shellPreferences.js";
import { initialsOf } from "./messageAuthors.js";
import { asleepBots } from "./asleepNote.js";

// Chat details (plan 4.4), for any chat but a direct one: who's in it (each opens their card), whether it's Public or
// Private and what that means, its files, its computer (D16, D-197) and recurring tasks, and leave, archive or delete.
// Every change is a command for the shell, which the server refuses for anyone it isn't theirs to make.
const props = defineProps({
  chat: { type: Object, required: true },
  // The chat's messages the page has: which of its bots are asleep (D-174).
  messages: { type: Array, default: () => [] },
  me: { type: String, default: "" },
  homeName: { type: String, default: "this home" },
  manages: { type: Boolean, default: false },
  computerNews: { type: Object, default: () => ({}) }
});
const emit = defineEmits(["open-member", "command", "open-computer", "edit-routine", "open-chat", "open-settings", "notify", "failure"]);

const command = (name, args = {}) => emit("command", { name, args });
const title = computed(() => chatTitle(props.chat, props.me));
const may = computed(() => chatRights(props.chat, { me: props.me, manages: props.manages }));
const inIt = computed(() => !props.chat.visiting);

// Its tabs: the chat itself, its folder, and its computer; the one open is kept on this device.
const TABS = [
  { value: "details", title: "Chat" },
  { value: "files", title: "Files" },
  { value: "computer", title: "Computer" }
];
const tab = computed({
  get: () => (TABS.some((entry) => entry.value === shellPreferences.detailsTab) ? shellPreferences.detailsTab : "details"),
  set: (value) => { shellPreferences.detailsTab = value; }
});

// Its title, renamed here by its maker and the home's owners and admins; an empty title names it by who's in it.
const renaming = ref(false);
const titleDraft = ref("");
function startRename() {
  titleDraft.value = props.chat.title || "";
  renaming.value = true;
}
function commitRename() {
  if (!renaming.value) return;
  renaming.value = false;
  if ((titleDraft.value.trim() || null) !== (props.chat.title || null)) command("renameChat", { chatId: props.chat.id, title: titleDraft.value.trim() || null });
}

const people = computed(() => [...props.chat.people].sort((a, b) =>
  Number(String(b.userId) === String(props.me)) - Number(String(a.userId) === String(props.me))));
// Its maker and the home's owners and admins take people out; the everyone chat has everyone in the home. A bot is
// taken out by anyone in the home from a public room, by its people from a private one.
const mayRemovePerson = (person) => may.value.removeMembers && !props.chat.everyone && String(person.userId) !== String(props.me);
// Its bots, the one that leads it first (D-197): the leader uses the chat's computer and runs its routines. Whoever may
// invite bots makes another bot in use the leader.
const leads = (member) => String(member.botId) === String(props.chat.leaderBotId ?? "");
const bots = computed(() => [...props.chat.bots].sort((a, b) => Number(leads(b)) - Number(leads(a))));
const mayLead = (member) => may.value.addBots && !props.chat.archivedAt && !member.archived && !leads(member);
// Whether its bots join in when useful (D-115): they and everyone else see it; they switch it.
// Off, a bot that answers when called listens for AWAKE_MINUTES after its reply, then sleeps (D-174); the clock moves
// once a minute, so a bot falls asleep while the details are open.
const now = ref(Date.now());
let clock = null;
onMounted(() => { clock = setInterval(() => { now.value = Date.now(); }, 60000); });
onBeforeUnmount(() => clearInterval(clock));
const asleep = computed(() => asleepBots(props.chat, props.messages, now.value));

const joinInNote = computed(() => (may.value.joinIn
  ? `On: a bot may reply without being called. Off: only when called, then it listens for ${AWAKE_MINUTES} minutes.`
  : "Only the person who started this chat and the home's owners and admins can change this."));

// The recurring tasks that run in this chat (D-132): its routines, each the shared row (MercbotRecurringTaskRow.vue),
// with its bot, schedule, switch and menu by the routine's rules (anyone pauses or deletes one; only its maker resumes
// or edits it, canResume), Undo after a pause (D-237), and a link to all of them in Settings, with what they cost.
const routines = ref(null);
// Only the chat's leader runs routines there (D-197): who to ask for one. It lists routines alone (its watches show on
// their bot's card and in Settings), so with none it says no routines, never that nothing runs here.
const noRoutines = computed(() => {
  const leader = leaderOf(props.chat);
  return leader
    ? `No routines run in this chat. Ask ${leader.name} to do something on a schedule: it runs this chat's routines.`
    : "No routines run in this chat. A bot that joins it can run some.";
});
const botOf = (botId) => (botId == null ? null : { id: String(botId), name: props.chat.bots.find((bot) => String(bot.botId) === String(botId))?.name || "A bot" });
// The chat's routines, each as a recurring task: null while they load, "failed" when they didn't (with Try again), else
// the list. Only the read begun last counts: an earlier chat's answer, arriving after another chat opened, is dropped.
let routinesRead = 0;
async function loadRoutines() {
  const read = ++routinesRead;
  const chatId = String(props.chat.id);
  routines.value = null;
  try {
    const listed = (await chatsApi.routinesIn(chatId)).routines || [];
    if (read === routinesRead) routines.value = listed.map((routine) => routineTask(routine, botOf(routine.botId)));
  } catch (error) {
    if (read !== routinesRead) return;
    routines.value = "failed";
    emit("failure", error);
  }
}
// Read as the Chat tab, which shows them, first shows for a chat: not while Files or Computer shows (Speed pass).
let routinesFor = null;
watch(() => [props.chat.id, tab.value], ([chatId, shown]) => {
  if (shown !== "details" || routinesFor === chatId) return;
  routinesFor = chatId;
  loadRoutines();
}, { immediate: true });
// A row's change, shown at once; one answering once another chat's routines show (or are being read) leaves them as
// they are: it was made, and that chat's list doesn't hold it.
function changedTask(task) {
  if (Array.isArray(routines.value)) routines.value = routines.value.map((entry) => (entry.id === task.id ? task : entry));
}
function deletedTask(id) {
  if (Array.isArray(routines.value)) routines.value = routines.value.filter((entry) => entry.id !== id);
}
const shownNow = computed(() => new Date(now.value));
// Settings → Recurring tasks, showing this chat's: what each costs, beside the home's others.
const openRecurringTasks = () => emit("open-settings", { section: "recurring-tasks", chat: String(props.chat.id) });

// Leave, Archive and Delete ask first.
const asking = ref("");
const question = computed(() => (asking.value ? chatQuestion(asking.value, props.chat, title.value) : null));
function confirmAsked() {
  command(QUESTION_COMMANDS[asking.value], { chatId: props.chat.id });
  asking.value = "";
}
</script>

<template>
  <div class="mb-chat-details">
    <div class="mb-chat-details__head">
      <MercbotChatAvatar :chat="chat" :me="me" :size="40" still />
      <div class="mb-chat-details__names">
        <v-text-field
          v-if="renaming"
          v-model="titleDraft"
          class="mb-chat-details__rename"
          aria-label="Chat name"
          placeholder="Its members' names"
          maxlength="120"
          autofocus
          @keydown.enter.prevent="commitRename"
          @keydown.esc.stop.prevent="renaming = false"
          @blur="commitRename"
          variant="outlined" density="comfortable" hide-details
        />
        <h2 v-else class="mb-chat-details__title">
          {{ title }}
          <button v-if="may.rename" type="button" class="mb-chat-details__edit" :aria-label="`Rename ${chatWord(chat)}`" @click="startRename">
            <v-icon icon="$edit" size="14" />
          </button>
        </h2>
        <p class="mb-chat-details__kind">
          <v-icon :icon="kindIcon(chat)" size="14" />
          <span>{{ kindLabel(chat) }}<template v-if="chat.archivedAt"> · Archived</template></span>
        </p>
      </div>
    </div>
    <p class="mb-chat-details__means">{{ kindMeaning(chat, homeName) }}</p>

    <v-tabs v-model="tab" density="compact" class="mb-tabs mb-chat-details__tabs">
      <v-tab v-for="entry in TABS" :key="entry.value" :value="entry.value">{{ entry.title }}</v-tab>
    </v-tabs>

    <template v-if="tab === 'details'">
      <section class="mb-chat-details__group" aria-label="People">
        <h3>People</h3>
        <ul class="mb-chat-details__members">
          <li v-for="person in people" :key="person.userId">
            <button type="button" class="mb-chat-details__member" @click="emit('open-member', `person:${person.userId}`)">
              <span class="mb-chat-details__initials" aria-hidden="true">{{ initialsOf(person.name) }}</span>
              <span class="mb-chat-details__member-name">{{ person.name }}<template v-if="String(person.userId) === String(me)"> (you)</template></span>
            </button>
            <button
              v-if="mayRemovePerson(person)"
              type="button"
              class="mb-chat-details__remove"
              :aria-label="`Take ${person.name} out of this chat`"
              @click="command('removePerson', { chatId: chat.id, userId: String(person.userId) })"
            >
              <v-icon icon="$close" size="14" />
            </button>
          </li>
        </ul>
      </section>

      <section class="mb-chat-details__group" aria-label="Bots">
        <h3>Bots</h3>
        <p v-if="!chat.bots.length" class="mb-chat-details__none">No bots in this chat.</p>
        <ul v-else class="mb-chat-details__members">
          <li v-for="member in bots" :key="member.botId">
            <button type="button" class="mb-chat-details__member" @click="emit('open-member', `bot:${member.botId}`)">
              <MercbotAvatar :bot="botFace(member)" :size="24" still />
              <span class="mb-chat-details__member-name">{{ member.name }}<template v-if="leads(member)"> · leads this chat</template><template v-if="member.archived"> · archived</template><template v-else-if="asleep.has(String(member.botId))"> · asleep</template></span>
            </button>
            <button
              v-if="mayLead(member)"
              type="button"
              class="mb-chat-details__lead"
              :aria-label="`Make ${member.name} leader`"
              title="Make leader: it uses the chat's computer and runs its routines"
              @click="command('makeLeader', { chatId: chat.id, botId: String(member.botId) })"
            >
              <v-icon icon="$star" size="14" />
            </button>
            <button
              v-if="may.removeBots"
              type="button"
              class="mb-chat-details__remove"
              :aria-label="`Take ${member.name} out of this chat`"
              @click="command('removeBot', { chatId: chat.id, botId: String(member.botId) })"
            >
              <v-icon icon="$close" size="14" />
            </button>
          </li>
        </ul>
        <div v-if="chat.bots.length && !chat.directBotId" class="mb-chat-details__setting">
          <span class="mb-chat-details__setting-text">
            <span class="mb-chat-details__setting-name">Bots join in when useful</span>
            <span class="mb-chat-details__setting-when">{{ joinInNote }}</span>
          </span>
          <MercbotSwitch
            :model-value="Boolean(chat.botsJoinIn)"
            :disabled="!may.joinIn"
            label="Bots join in when useful"
            @update:model-value="command('setJoinIn', { chatId: chat.id, on: Boolean($event) })"
          />
        </div>
      </section>

      <section class="mb-chat-details__group" aria-label="Recurring tasks">
        <h3>Recurring tasks</h3>
        <v-skeleton-loader v-if="routines === null" type="list-item-two-line" class="mb-chat-details__loading" />
        <v-alert v-else-if="routines === 'failed'" type="error" variant="tonal" density="compact" class="mb-chat-details__failed">
          Recurring tasks didn't load.
          <template #append>
            <v-btn size="small" variant="text" prepend-icon="$refresh" @click="loadRoutines">Try again</v-btn>
          </template>
        </v-alert>
        <p v-else-if="!routines.length" class="mb-chat-details__none">{{ noRoutines }}</p>
        <template v-else>
          <ul class="mb-chat-details__tasks">
            <MercbotRecurringTaskRow
              v-for="task in routines"
              :key="task.id"
              :task="task"
              :now="shownNow"
              :here-chat-id="String(chat.id)"
              show-bot
              @changed="changedTask"
              @deleted="deletedTask"
              @notify="(message, action) => emit('notify', message, action)"
              @failure="emit('failure', $event)"
              @open-chat="emit('open-chat', $event)"
              @edit-routine="emit('edit-routine', $event)"
            />
          </ul>
          <button type="button" class="mb-chat-details__all" aria-label="See all, with what they cost" @click="openRecurringTasks">See all, with what they cost →</button>
        </template>
      </section>

      <section class="mb-chat-details__group mb-chat-details__actions" aria-label="This chat">
        <button v-if="may.leave && inIt" type="button" class="mb-chat-details__action" @click="asking = 'leave'">
          <v-icon icon="$logout" size="16" /> {{ leaveLabel(chat) }}
        </button>
        <button v-if="may.archive && !chat.archivedAt" type="button" class="mb-chat-details__action" @click="asking = 'archive'">
          <v-icon icon="$archive" size="16" /> Archive
        </button>
        <button v-if="chat.kind === 'private' && !chat.archivedAt && !chat.hidden && inIt" type="button" class="mb-chat-details__action" @click="command('hide', { chatId: chat.id })">
          <v-icon icon="$visibilityOff" size="16" /> Hide from sidebar
        </button>
        <button v-if="may.unarchive && chat.archivedAt" type="button" class="mb-chat-details__action" @click="command('unarchiveChat', { chatId: chat.id })">
          <v-icon icon="$unarchive" size="16" /> Unarchive
        </button>
        <button v-if="may.remove" type="button" class="mb-chat-details__action mb-chat-details__action--danger" @click="asking = 'remove'">
          <v-icon icon="$delete" size="16" /> Delete {{ chatWord(chat) }}
        </button>
        <p v-if="chat.everyone" class="mb-chat-details__none">Everyone in {{ homeName }} is in this chat, for as long as they're in the home.</p>
      </section>
    </template>

    <!-- The file browser, opened at this chat's folder, with every other place beside it. -->
    <FileBrowser v-else-if="tab === 'files'" :key="`files-${chat.id}`" :chat="chat" />

    <MercbotChatComputers
      v-else
      :chat="chat"
      :me="me"
      :home-name="homeName"
      :manages="manages"
      :computer-news="computerNews"
      @open-live="emit('open-computer', $event)"
      @failure="emit('failure', $event)"
    />

    <MercbotConfirmDialog
      :model-value="Boolean(question)"
      :title="question?.title || ''"
      :text="question?.text || ''"
      :confirm-label="question?.confirmLabel"
      :danger="Boolean(question?.danger)"
      @update:model-value="!$event && (asking = '')"
      @confirm="confirmAsked"
    />
  </div>
</template>

<style scoped>
.mb-chat-details {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mb-chat-details__head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.mb-chat-details__names {
  min-width: 0;
}

.mb-chat-details__title {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
  overflow-wrap: anywhere;
}

.mb-chat-details__edit,
.mb-chat-details__remove,
.mb-chat-details__lead {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 50%;
  background: none;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
}

.mb-chat-details__edit:focus-visible,
.mb-chat-details__remove:focus-visible,
.mb-chat-details__lead:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-chat-details__rename {
  width: 100%;
}

.mb-chat-details__kind {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 2px 0 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-chat-details__means,
.mb-chat-details__none {
  margin: 0;
  font-size: 12px;
  line-height: 17px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-chat-details__group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.mb-chat-details__loading {
  background: transparent;
}

.mb-chat-details__failed {
  font-size: 12px;
}

.mb-chat-details__group h3 {
  margin: 6px 0 2px;
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-chat-details__members,
.mb-chat-details__tasks {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* The shared rows sit on the panel, flush with its other groups, as Settings' sit in a card. */
.mb-chat-details__tasks :deep(.mb-tasks__row) {
  padding-right: 0;
  padding-left: 0;
}

.mb-chat-details__all {
  align-self: flex-start;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  color: rgb(var(--v-theme-link));
  text-align: left;
  cursor: pointer;
}

.mb-chat-details__all:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-chat-details__members li,
.mb-chat-details__setting {
  display: flex;
  align-items: center;
  gap: 6px;
}

.mb-chat-details__setting {
  margin-top: 6px;
}

.mb-chat-details__member {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
  height: 36px;
  padding: 0 6px;
  border: 0;
  border-radius: 8px;
  background: none;
  font: inherit;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface));
  text-align: left;
  cursor: pointer;
}

.mb-chat-details__member:hover {
  background: rgb(var(--v-theme-surface-container-highest));
}

.mb-chat-details__member-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-chat-details__initials {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-highest));
  font-size: 11px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-chat-details__setting-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.mb-chat-details__setting-name {
  font-size: 13px;
}

.mb-chat-details__setting-when {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-chat-details__actions {
  padding-top: 8px;
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
}

.mb-chat-details__action {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 6px;
  border: 0;
  border-radius: 8px;
  background: none;
  font: inherit;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface));
  text-align: left;
  cursor: pointer;
}

.mb-chat-details__member:focus-visible,
.mb-chat-details__action:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}

.mb-chat-details__action:hover {
  background: rgb(var(--v-theme-surface-container-highest));
}

.mb-chat-details__action--danger {
  color: rgb(var(--v-theme-error));
}
</style>
