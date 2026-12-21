<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { saidByServer, spentWords } from "./accountApi.js";
import { botsApi } from "./botsApi.js";
import { homeChanges } from "./homesApi.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotRecurringTaskRow from "./MercbotRecurringTaskRow.vue";
import { FILTERS, groupsOf, kept, narrowed, summaryParts } from "./recurringTasksView.js";

// Settings → Recurring tasks (D-132): every routine and watch in the chats the person can open and every app's job,
// grouped by bot, each with where it runs, when in words, its last and next run, its state and what it cost in the last
// 30 days. Each is the shared row (MercbotRecurringTaskRow.vue), whose switch and menu act by its own kind's rules
// (`can`, recurringTaskActions.js); the list is read again after each change. A bot's card opens it filtered to that
// bot (`bot`), a chat's details to that chat (`chat`): the list the person may see, narrowed here.
const props = defineProps({
  bot: { type: String, default: "" },
  chat: { type: String, default: "" }
});
// `open-chat` (a chat's id), `edit-routine` (the routine) and `open-app` (an app's slug) leave Settings for it.
const emit = defineEmits(["failure", "notify", "open-chat", "edit-routine", "open-app"]);

const list = ref(null);
// Why the list couldn't load, in the server's words when it said some; shown in place, with Try again.
const failed = ref("");
const filter = ref("all");
const sort = ref("bot");
const onlyBot = ref(props.bot);
const onlyChat = ref(props.chat);
const now = ref(new Date());

// Reads can overlap (the page opening, a change, the home's news): only the latest one's answer counts.
let reads = 0;
async function load() {
  const read = (reads += 1);
  failed.value = "";
  try {
    const answer = await botsApi.recurringTasks();
    if (read !== reads) return;
    list.value = answer;
    now.value = new Date();
  } catch (error) {
    if (read !== reads) return;
    failed.value = saidByServer(error, "Try again in a moment.");
    // A list already on screen stays; only then is the failure told apart from it.
    if (list.value) emit("failure", error);
  }
}
onMounted(load);
watch(homeChanges, load);
watch(() => props.bot, (bot) => {
  onlyBot.value = bot;
});
watch(() => props.chat, (chat) => {
  onlyChat.value = chat;
});

// The top line counts what's shown: one bot's or one chat's tasks when the list is at one, else the whole home's.
const summary = computed(() => {
  if (!list.value) return null;
  if (!onlyBot.value && !onlyChat.value) return summaryParts(list.value);
  return summaryParts({ tasks: narrowed(list.value.tasks, { bot: onlyBot.value, chat: onlyChat.value }), others: null, notListedNano: 0 });
});
const groups = computed(() => (list.value ? groupsOf(list.value.tasks, { filter: filter.value, bot: onlyBot.value, chat: onlyChat.value, sort: sort.value }) : []));
const botName = computed(() => list.value?.tasks.find((task) => task.bot?.id === onlyBot.value)?.bot.name || "this bot");
const chatName = computed(() => narrowed(list.value?.tasks || [], { chat: onlyChat.value })[0]?.where.chatTitle || "this chat");
// A chip for each kind and state the list has, and the one chosen.
const filters = computed(() => FILTERS.filter((entry) =>
  entry.value === "all" || entry.value === filter.value || (list.value?.tasks || []).some((task) => kept(task, entry.value))));

const keyOf = (task) => `${task.kind}:${task.id}`;

// A row's change shows at once, then the list is read again for what the server says now (its state, `can`, cost).
function changed(task) {
  if (list.value) list.value = { ...list.value, tasks: list.value.tasks.map((entry) => (keyOf(entry) === keyOf(task) ? task : entry)) };
  return load();
}
function deleted(task) {
  if (list.value) list.value = { ...list.value, tasks: list.value.tasks.filter((entry) => keyOf(entry) !== keyOf(task)) };
  return load();
}
function showEverything() {
  filter.value = "all";
  onlyBot.value = "";
  onlyChat.value = "";
}
</script>

<template>
  <section class="mb-tasks">
    <div v-if="list === null && !failed" class="mb-set-card" aria-busy="true" aria-label="Loading recurring tasks">
      <v-skeleton-loader type="list-item-two-line@3" class="mb-tasks__skeleton" aria-hidden="true" />
    </div>

    <div v-else-if="failed && list === null" class="mb-set-card">
      <div class="mb-set-row">
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">The recurring tasks couldn't load.</span>
          <span class="mb-set-row__description">{{ failed }}</span>
        </span>
        <MercbotPill @click="load">Try again</MercbotPill>
      </div>
    </div>

    <template v-else>
      <p class="mb-tasks__summary" data-testid="recurring-summary">
        <span>{{ summary.parts.join(" · ") }}</span>
        <span class="mb-tasks__spent">{{ summary.spent }} in the last 30 days{{ list.costScope === "own" ? ", on tasks that run as you" : "" }}</span>
      </p>

      <div v-if="list.tasks.length" class="mb-tasks__tools">
        <!-- Filter chips: to a screen reader a group named Show of toggle buttons, the one chosen pressed. -->
        <v-chip-group v-model="filter" mandatory selected-class="mb-tasks__chip--on" role="group" aria-label="Show">
          <v-chip v-for="entry in filters" :key="entry.value" :value="entry.value" size="small" variant="outlined" class="mb-tasks__chip" role="button" :aria-pressed="filter === entry.value">
            {{ entry.label }}
          </v-chip>
        </v-chip-group>
        <MercbotMenu location="bottom end" :offset="4">
          <template #activator="{ props: sortProps }">
            <MercbotPill v-bind="sortProps" :aria-label="`Sort: ${sort === 'cost' ? 'by cost' : 'by bot'}`">
              {{ sort === "cost" ? "By cost" : "By bot" }} <v-icon icon="$expand" size="14" />
            </MercbotPill>
          </template>
          <template #default="{ menu }">
            <v-list v-bind="menu" density="compact" class="py-1" width="180">
              <v-list-item min-height="32" class="px-3" role="menuitemradio" :aria-checked="String(sort === 'bot')" @click="sort = 'bot'"><span class="mb-tasks__menu">By bot</span></v-list-item>
              <v-list-item min-height="32" class="px-3" role="menuitemradio" :aria-checked="String(sort === 'cost')" @click="sort = 'cost'"><span class="mb-tasks__menu">By cost</span></v-list-item>
            </v-list>
          </template>
        </MercbotMenu>
      </div>

      <div v-if="onlyBot || onlyChat" class="mb-tasks__only">
        <v-chip v-if="onlyBot" size="small" closable :close-label="`Show every bot's tasks`" @click:close="onlyBot = ''">Only {{ botName }}</v-chip>
        <v-chip v-if="onlyChat" size="small" closable :close-label="`Show every chat's tasks`" @click:close="onlyChat = ''">Only {{ chatName }}</v-chip>
      </div>

      <div v-if="!list.tasks.length" class="mb-set-card" data-testid="recurring-empty">
        <div class="mb-set-row mb-tasks__empty">
          <v-icon icon="$clockLoaderHalf" size="20" class="mb-tasks__empty-icon" />
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">No recurring tasks yet</span>
            <span class="mb-set-row__description">Ask a bot in any chat, for example: “Check the weather every morning at 7.”</span>
          </span>
        </div>
      </div>
      <p v-else-if="!groups.length" class="mb-tasks__none">
        Nothing here with this filter.
        <button type="button" class="mb-tasks__where" @click="showEverything">Show every task</button>
      </p>

      <div v-for="group in groups" :key="group.key" class="mb-tasks__group">
        <p class="mb-set-group mb-tasks__group-head">
          <MercbotAvatar v-if="group.bot" :bot="group.bot" :size="18" still />
          <v-icon v-else-if="group.key === 'apps'" icon="$apps" size="16" />
          {{ group.title }}
        </p>
        <ul class="mb-set-card mb-tasks__list">
          <MercbotRecurringTaskRow
            v-for="task in group.tasks"
            :key="keyOf(task)"
            :task="task"
            :now="now"
            show-chat
            :show-bot="sort === 'cost'"
            show-cost
            @changed="changed"
            @deleted="deleted(task)"
            @notify="(message, action) => emit('notify', message, action)"
            @failure="emit('failure', $event)"
            @open-chat="emit('open-chat', $event)"
            @open-app="emit('open-app', $event)"
            @edit-routine="emit('edit-routine', $event)"
          />
        </ul>
      </div>

      <div v-if="list.others || list.notListedNano || list.notListedUnknownCalls" class="mb-set-card">
        <div v-if="list.others" class="mb-set-row" data-testid="recurring-others">
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">{{ list.others.count }} more {{ list.others.count === 1 ? "task" : "tasks" }} in chats you can't open</span>
            <span class="mb-set-row__description">They run as the people who set them up, in chats only they and the people there can open.</span>
          </span>
          <span class="mb-tasks__cost">{{ spentWords(list.others.costNano, list.others.unknownCalls) }}</span>
        </div>
        <div v-if="list.notListedNano || list.notListedUnknownCalls" class="mb-set-row">
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">Tasks no longer listed here</span>
            <span class="mb-set-row__description">What tasks since deleted cost in the last 30 days{{ list.costScope === "own" ? ", and yours in chats you've left" : "" }}.</span>
          </span>
          <span class="mb-tasks__cost">{{ spentWords(list.notListedNano, list.notListedUnknownCalls) }}</span>
        </div>
      </div>

      <p class="mb-set-caption mb-tasks__caption">
        A task's cost is what its runs' AI work cost in the last 30 days, counted since this list began.
        {{ list.costScope === "own" ? "You see the costs of the tasks that run as you; owners and admins see every task's." : "Owners and admins see every task's cost; members see their own." }}
        Apps' jobs run without AI.
      </p>
    </template>
  </section>
</template>

<style scoped>
.mb-tasks__summary {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 16px;
  max-width: 636px;
  margin: 0 0 12px;
  font-size: 14px;
  line-height: 20px;
}

.mb-tasks__spent {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-tasks__tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  max-width: 636px;
  margin-bottom: 14px;
}

.mb-tasks__tools :deep(.v-slide-group__content) {
  flex-wrap: wrap;
}

.mb-tasks__chip--on {
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}

.mb-tasks__only {
  margin: -4px 0 14px;
}

.mb-tasks__group-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.mb-tasks__list {
  padding: 0;
  list-style: none;
}

.mb-tasks__where {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  color: rgb(var(--v-theme-link));
  cursor: pointer;
}

.mb-tasks__where:hover {
  text-decoration: underline;
}

.mb-tasks__where:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-tasks__cost {
  min-width: 64px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.mb-tasks__menu {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.mb-tasks__empty-icon,
.mb-tasks__none {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-tasks__none {
  margin: 0 0 26px;
  font-size: 13px;
}

.mb-tasks__caption {
  margin-top: 0;
}

/* The list on its way: rows in their shape, on the card's own surface (docs/ui-style.md, section 9). */
.mb-tasks__skeleton {
  background: transparent;
}

/* On a phone, a cost reads from the left, as each task's row's does under its words (MercbotRecurringTaskRow.vue). */
@media (max-width: 599px) {
  .mb-tasks__cost {
    flex: 1;
    text-align: left;
  }
}
</style>
