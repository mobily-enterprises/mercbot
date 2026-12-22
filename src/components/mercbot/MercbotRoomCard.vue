<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { AWAKE_MINUTES } from "@local/bots/shared/awake";
import FileBrowser from "../files/FileBrowser.vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotChatComputers from "./MercbotChatComputers.vue";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotMemberCard from "./MercbotMemberCard.vue";
import MercbotRecurringTaskRow from "./MercbotRecurringTaskRow.vue";
import MercbotSwitch from "./MercbotSwitch.vue";
import { QUESTION_COMMANDS, chatQuestion, chatRights, chatWord } from "./chatMenus.js";
import { botFace, chatTitle, kindIcon, kindLabel, kindMeaning, leaderOf } from "./chatView.js";
import { initialsOf } from "./messageAuthors.js";
import { asleepBots } from "./asleepNote.js";
import { roomCardParts } from "./roomCard.js";
import { mayTakeOut, useChatRename, useChatRoutines } from "./useChatDetails.js";
import { memberCardListeners, memberOf } from "./memberCards.js";

// The Room card (amazing mode, D-322; plan item 5): Chat details (MercbotChatDetails.vue, Classic's, unchanged) as one
// card in the chat, on the shared dialog frame, for the chat open: its People, Bots, Files, Computer and Tasks as tabs,
// its name renamed in place, its bots' join-in, the person's own switches (Pin, Mute, Put away) and Mark read at its
// foot, then Copy ID, Leave, Put in the attic and Delete, the last three each through a confirm card. A den or a quiet
// corner (a chat with one bot or one person) is that bot's or person's card, as Classic's details are for it. A person
// or bot tapped in the card opens their card inside it, with a way back. What it offers is roomCard.js's, the same
// rights Classic has; every change is a command the shell already runs (`command`), which the server refuses for anyone
// it isn't theirs to make.
const props = defineProps({
  open: { type: Boolean, required: true },
  chat: { type: Object, required: true },
  // The chat's messages the page has: which of its bots are asleep (D-174).
  messages: { type: Array, default: () => [] },
  me: { type: String, default: "" },
  homeName: { type: String, default: "this home" },
  manages: { type: Boolean, default: false },
  computerNews: { type: Object, default: () => ({}) },
  // The home's bots and people (useTeam), for a member's card; the person's chats, for the chats they share.
  teamBots: { type: Array, default: () => [] },
  people: { type: Array, default: () => [] },
  chats: { type: Array, default: () => [] },
  mood: { type: String, default: "idle" },
  // The tab it opens on: People, or Files and Tasks from the room's filing cabinet and clock (plan item 29).
  tab: { type: String, default: "people" }
});
const emit = defineEmits([
  "close", "command", "open-computer", "edit-routine", "open-chat", "open-page", "message", "changed", "messages",
  "failure", "notify"
]);

const command = (name, args = {}) => emit("command", { name, args });
const run = (entry) => emit("command", entry.command);
const title = computed(() => chatTitle(props.chat, props.me));
const parts = computed(() => roomCardParts(props.chat, { me: props.me, manages: props.manages }));
const may = computed(() => chatRights(props.chat, { me: props.me, manages: props.manages }));

// It's the open chat's card: another chat opening puts it away, rather than showing that one's.
watch(() => props.chat.id, () => { if (props.open) emit("close"); });

// A member's card: a den's bot or a quiet corner's person, or one tapped in a room's People or Bots ("bot:7",
// "person:2"), shown in the card with Back to the room.
const opened = ref("");
watch(() => props.open, (open) => { if (!open) opened.value = ""; });
// The same member card a bot's or person's own card shows (memberCards.js), telling the shell the same.
const team = () => ({ teamBots: props.teamBots, people: props.people });
const member = computed(() => {
  if (opened.value) {
    const [kind, id] = opened.value.split(":");
    const known = kind === "person" ? props.chat.people.find((entry) => String(entry.userId) === id) : null;
    return memberOf(kind, id, team(), known?.name || "");
  }
  if (props.chat.directBotId) return memberOf("bot", props.chat.directBotId, team());
  if (props.chat.directPerson) return memberOf("person", props.chat.directPerson.userId, team(), props.chat.directPerson.name);
  return null;
});
const memberListeners = memberCardListeners(emit, () => member.value?.bot?.id);
// The chat a member's card is shown for: the den or quiet corner itself; none for one opened from a room.
const memberChat = computed(() => (opened.value ? null : props.chat));
const memberName = computed(() => (member.value?.kind === "bot" ? member.value.bot.name : member.value?.person.name || ""));
const frameTitle = computed(() => (member.value ? `${memberName.value}'s card` : title.value));

// Its tabs, a room's: the one asked for each time it opens, People unless the cabinet or the clock opened it.
const tab = ref(props.tab);
watch(() => props.open, (open) => { if (open) tab.value = props.tab; });

// Its name, renamed in place by its maker and the home's owners and admins; empty names it by who's in it.
const { renaming, titleDraft, startRename, commitRename } = useChatRename(() => props.chat, command);

// People, you first; taken out by its maker and the home's owners and admins, never themselves or from the everyone chat.
const roomPeople = computed(() => [...props.chat.people].sort((a, b) =>
  Number(String(b.userId) === String(props.me)) - Number(String(a.userId) === String(props.me))));
// Bots, the one that leads it first (D-197).
const leads = (entry) => String(entry.botId) === String(props.chat.leaderBotId ?? "");
const roomBots = computed(() => [...props.chat.bots].sort((a, b) => Number(leads(b)) - Number(leads(a))));
const mayLead = (entry) => may.value.addBots && !props.chat.archivedAt && !entry.archived && !leads(entry);
// A bot that answers when called sleeps AWAKE_MINUTES after its reply (D-174); the clock moves once a minute.
const now = ref(Date.now());
let clock = null;
onMounted(() => { clock = setInterval(() => { now.value = Date.now(); }, 60000); });
onBeforeUnmount(() => clearInterval(clock));
const asleep = computed(() => asleepBots(props.chat, props.messages, now.value));
const joinInNote = computed(() => (parts.value.joinInHeld
  ? "Only the person who started this room and the home's owners and admins can change this."
  : `On: a bot may reply without being called. Off: only when called, then it listens for ${AWAKE_MINUTES} minutes.`));

// Tasks: the room's routines (D-132, useChatDetails.js), each the shared row, read as the Tasks tab first shows for a room.
const { routines, loadRoutines, changedTask, deletedTask } = useChatRoutines(() => props.chat, (error) => emit("failure", error));
const noRoutines = computed(() => {
  const leader = leaderOf(props.chat);
  return leader
    ? `No routines run in this room. Ask ${leader.name} to do something on a schedule: it runs this room's routines.`
    : "No routines run in this room. A bot that joins it can run some.";
});
let routinesFor = null;
watch(() => [props.open, props.chat.id, tab.value], ([open, chatId, shown]) => {
  if (!open || shown !== "tasks" || routinesFor === chatId) return;
  routinesFor = chatId;
  loadRoutines();
}, { immediate: true });
const shownNow = computed(() => new Date(now.value));

// Leave, Put in the attic and Delete ask first, each a confirm card; leaving or deleting puts the card away too. Taking
// someone out of the room asks too (plan: people are never taken out without a card), and the card stays open.
const asking = ref("");
const takingOut = ref(null);
const question = computed(() => {
  if (takingOut.value) {
    return {
      title: `Take ${takingOut.value.name} out of “${title.value}”?`,
      text: props.chat.kind === "private"
        ? "It's private, so they can't open it again unless someone adds them back."
        : "It's public, so they can still open it and come back in.",
      confirmLabel: "Take out",
      danger: false
    };
  }
  return asking.value ? chatQuestion(asking.value, props.chat, title.value) : null;
});
function act(entry) {
  if (entry.ask) asking.value = entry.ask;
  else run(entry);
}
const takeOut = (person) => { takingOut.value = person; };
function dismissQuestion() {
  asking.value = "";
  takingOut.value = null;
}
function confirmAsked() {
  const action = asking.value;
  const person = takingOut.value;
  dismissQuestion();
  if (person) {
    command("removePerson", { chatId: props.chat.id, userId: String(person.userId) });
    return;
  }
  command(QUESTION_COMMANDS[action], { chatId: props.chat.id });
  if (action !== "archive") emit("close");
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="frameTitle" :width="560" :frame="{ class: 'mb-room-card' }" @close="emit('close')">
    <button v-if="opened" type="button" class="mb-room-card__back" @click="opened = ''">
      <v-icon icon="$arrowBack" size="16" /> Back to {{ title }}
    </button>

    <MercbotMemberCard
      v-if="member"
      :key="opened || `chat-${chat.id}`"
      :member="member"
      :chat="memberChat"
      :messages="memberChat ? messages : []"
      :chats="chats"
      :me="me"
      :home-name="homeName"
      :manages="manages"
      :mood="mood"
      :all-bots="teamBots"
      v-on="memberListeners"
    />

    <div v-else class="mb-room-card__room">
      <div class="mb-room-card__names">
        <v-text-field
          v-if="renaming"
          v-model="titleDraft"
          aria-label="Room name"
          placeholder="Its members' names"
          maxlength="120"
          autofocus
          @keydown.enter.prevent="commitRename"
          @keydown.esc.stop.prevent="renaming = false"
          @blur="commitRename"
          variant="outlined" density="comfortable" hide-details
        />
        <p v-else class="mb-room-card__name">
          {{ title }}
          <button v-if="parts.rename" type="button" class="mb-room-card__icon" :aria-label="`Rename ${chatWord(chat)}`" @click="startRename">
            <v-icon icon="$edit" size="14" />
          </button>
        </p>
        <p class="mb-room-card__kind">
          <v-icon :icon="kindIcon(chat)" size="14" />
          <span>{{ kindLabel(chat) }}<template v-if="chat.archivedAt"> · In the attic</template></span>
        </p>
        <p class="mb-room-card__note">{{ kindMeaning(chat, homeName) }}</p>
      </div>

      <v-tabs v-model="tab" density="compact" class="mb-tabs" show-arrows>
        <v-tab v-for="entry in parts.tabs" :key="entry.value" :value="entry.value">{{ entry.title }}</v-tab>
      </v-tabs>

      <section v-if="tab === 'people'" class="mb-room-card__group" aria-label="People">
        <ul class="mb-room-card__members">
          <li v-for="person in roomPeople" :key="person.userId">
            <button type="button" class="mb-room-card__member" @click="opened = `person:${person.userId}`">
              <span class="mb-room-card__initials" aria-hidden="true">{{ initialsOf(person.name) }}</span>
              <span class="mb-room-card__member-name">{{ person.name }}<template v-if="String(person.userId) === String(me)"> (you)</template></span>
            </button>
            <button
              v-if="mayTakeOut(chat, person, { me, may })"
              type="button"
              class="mb-room-card__icon"
              :aria-label="`Take ${person.name} out of this room`"
              @click="takeOut(person)"
            >
              <v-icon icon="$close" size="14" />
            </button>
          </li>
        </ul>
        <p v-if="chat.everyone" class="mb-room-card__note">Everyone in {{ homeName }} is in this room, for as long as they're in the home.</p>
      </section>

      <section v-else-if="tab === 'bots'" class="mb-room-card__group" aria-label="Bots">
        <p v-if="!chat.bots.length" class="mb-room-card__note">No bots in this room.</p>
        <ul v-else class="mb-room-card__members">
          <li v-for="entry in roomBots" :key="entry.botId">
            <button type="button" class="mb-room-card__member" @click="opened = `bot:${entry.botId}`">
              <MercbotAvatar :bot="botFace(entry)" :size="24" still />
              <span class="mb-room-card__member-name">{{ entry.name }}<template v-if="leads(entry)"> · leads this room</template><template v-if="entry.archived"> · archived</template><template v-else-if="asleep.has(String(entry.botId))"> · asleep</template></span>
            </button>
            <button
              v-if="mayLead(entry)"
              type="button"
              class="mb-room-card__icon"
              :aria-label="`Make ${entry.name} leader`"
              @click="command('makeLeader', { chatId: chat.id, botId: String(entry.botId) })"
            >
              <v-icon icon="$star" size="14" />
            </button>
            <button
              v-if="may.removeBots"
              type="button"
              class="mb-room-card__icon"
              :aria-label="`Take ${entry.name} out of this room`"
              @click="command('removeBot', { chatId: chat.id, botId: String(entry.botId) })"
            >
              <v-icon icon="$close" size="14" />
            </button>
          </li>
        </ul>
        <div v-if="parts.joinIn" class="mb-room-card__setting">
          <span class="mb-room-card__setting-text">
            <span>Bots join in when useful</span>
            <span class="mb-room-card__note">{{ joinInNote }}</span>
          </span>
          <MercbotSwitch
            :model-value="Boolean(chat.botsJoinIn)"
            :disabled="parts.joinInHeld"
            label="Bots join in when useful"
            @update:model-value="command('setJoinIn', { chatId: chat.id, on: Boolean($event) })"
          />
        </div>
      </section>

      <FileBrowser v-else-if="tab === 'files'" :key="`files-${chat.id}`" :chat="chat" />

      <MercbotChatComputers
        v-else-if="tab === 'computer'"
        :chat="chat"
        :me="me"
        :home-name="homeName"
        :manages="manages"
        :computer-news="computerNews"
        @open-live="emit('open-computer', $event)"
        @failure="emit('failure', $event)"
      />

      <section v-else class="mb-room-card__group" aria-label="Tasks">
        <v-skeleton-loader v-if="routines === null" type="list-item-two-line" class="mb-room-card__loading" />
        <v-alert v-else-if="routines === 'failed'" type="error" variant="tonal" density="compact">
          Recurring tasks didn't load.
          <template #append>
            <v-btn size="small" variant="text" prepend-icon="$refresh" @click="loadRoutines">Try again</v-btn>
          </template>
        </v-alert>
        <p v-else-if="!routines.length" class="mb-room-card__note">{{ noRoutines }}</p>
        <ul v-else class="mb-room-card__members">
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
      </section>
    </div>

    <!-- The person's own switches, then what can be done to the chat itself, Delete last. -->
    <div v-if="parts.switches.length || parts.read" class="mb-room-card__switches" aria-label="Yours" role="group">
      <label v-for="entry in parts.switches" :key="entry.id" class="mb-room-card__switch">
        <MercbotSwitch :model-value="entry.on" :disabled="entry.held" :label="entry.title" @update:model-value="run(entry)" />
        <span aria-hidden="true">{{ entry.title }}</span>
      </label>
      <button v-if="parts.read" type="button" class="mb-room-card__action" @click="run(parts.read)">
        <v-icon :icon="chat.unread ? '$drafts' : '$markEmailUnread'" size="16" /> {{ parts.read.title }}
      </button>
    </div>
    <div class="mb-room-card__foot" aria-label="This room" role="group">
      <button
        v-for="entry in parts.foot"
        :key="entry.id"
        type="button"
        class="mb-room-card__action"
        :class="{ 'mb-room-card__action--danger': entry.danger }"
        @click="act(entry)"
      >
        {{ entry.title }}
      </button>
    </div>

    <MercbotConfirmDialog
      :model-value="Boolean(question)"
      :title="question?.title || ''"
      :text="question?.text || ''"
      :confirm-label="question?.confirmLabel"
      :danger="Boolean(question?.danger)"
      @update:model-value="!$event && dismissQuestion()"
      @confirm="confirmAsked"
    />
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-room-card__room,
.mb-room-card__group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mb-room-card__name {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
  overflow-wrap: anywhere;
}

.mb-room-card__kind {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 2px 0 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-room-card__note {
  margin: 0;
  font-size: 12px;
  line-height: 17px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-room-card__loading {
  background: transparent;
}

.mb-room-card__members {
  margin: 0;
  padding: 0;
  list-style: none;
}

.mb-room-card__members li,
.mb-room-card__setting {
  display: flex;
  align-items: center;
  gap: 6px;
}

.mb-room-card__setting-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  font-size: 13px;
}

.mb-room-card__member,
.mb-room-card__action,
.mb-room-card__back {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  font: inherit;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface));
  text-align: left;
  cursor: pointer;
}

.mb-room-card__member {
  flex: 1;
  min-width: 0;
}

.mb-room-card__back {
  align-self: flex-start;
  margin-bottom: 4px;
  color: rgb(var(--v-theme-link));
}

.mb-room-card__member:hover,
.mb-room-card__action:hover,
.mb-room-card__back:hover {
  background: rgb(var(--v-theme-surface-container-highest));
}

.mb-room-card__member-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-room-card__initials {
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

.mb-room-card__icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: none;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
}

.mb-room-card__switches,
.mb-room-card__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 16px;
  margin-top: 12px;
  padding-top: 8px;
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
}

.mb-room-card__switch {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  font-size: 13px;
}

.mb-room-card__action--danger {
  color: rgb(var(--v-theme-error));
}

.mb-room-card__member:focus-visible,
.mb-room-card__action:focus-visible,
.mb-room-card__back:focus-visible,
.mb-room-card__icon:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}
</style>
