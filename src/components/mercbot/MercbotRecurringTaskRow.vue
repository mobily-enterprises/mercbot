<script setup>
import { computed, getCurrentInstance, ref, toHandlerKey } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotContextMenu from "./MercbotContextMenu.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotSwitch from "./MercbotSwitch.vue";
import {
  deleteQuestion, deleteTask, doneWords, menuOf, opensElsewhere, resumableByMe, switchLabel, switchNote, switchTask, switchable, switchedOn, switchedTask
} from "./recurringTaskActions.js";
import { KIND_LABELS, costWords, whenWords } from "./recurringTasksView.js";

// One recurring task (D-132) as a row, the same in Settings → Recurring tasks, a chat's details and a bot's card: its
// name and kind (and Paused), when in words, why it needs attention (a routine waiting for a bot, a watch Mercbot paused,
// D-134), where it runs (`showChat`) and its bot (`showBot`), its cost only where the place shows costs (`showCost`),
// its switch and its ⋯ (or a right-click) menu (recurringTaskActions.js). Its own actions are done here, each sent once
// (the switch is pending, v-pending, until the answer) and said in the snackbar (`notify`): a pause offers Undo to
// whoever may resume it (D-237), which resumes it; Delete asks the one question first.
const props = defineProps({
  task: { type: Object, required: true },
  showBot: { type: Boolean, default: false },
  showChat: { type: Boolean, default: false },
  showCost: { type: Boolean, default: false },
  // The chat it's shown beside, whose own tasks offer no way to open it.
  hereChatId: { type: String, default: null },
  // Now, for its next and last runs in words; the place's own clock.
  now: { type: Date, default: () => new Date() }
});
// `changed` (the task as it is now) and `deleted` (its id) let the place show it at once and read its list again;
// `edit-routine` ({ id, name, chatId }), `open-chat` (a chat's id) and `open-app` (an app's slug) leave the place for it.
const emit = defineEmits(["changed", "deleted", "edit-routine", "open-chat", "open-app", "notify", "failure"]);

const instance = getCurrentInstance();
/**
 * Tells the place `event`, as emit does, even once this row has gone: a pause's Undo can come after the place hid the
 * task it paused (Settings' Needs attention), when Vue's emit says nothing, and the place must still read its list again
 * and say it's resumed. Its listeners then are those the place last gave the row.
 */
function tell(event, ...args) {
  if (!instance.isUnmounted) return emit(event, ...args);
  for (const listener of [instance.vnode.props?.[toHandlerKey(event)]].flat()) listener?.(...args);
}

// Its switch or Delete on its way: one at a time, each sent once.
const busy = ref(false);
const deleting = ref(false);
// Its menu at the pointer, drawn the first time a right-click asks for it.
const pointMenu = ref({ drawn: false, open: false, target: [0, 0] });

function whenLine(task) {
  const parts = [task.schedule];
  if (task.nextRunAt && task.state === "running") {
    // A run its runner hasn't picked up yet is due, never "ago".
    const due = new Date(task.nextRunAt) <= props.now;
    parts.push(due ? "Next: due now" : `Next ${whenWords(task.nextRunAt, props.now)}`);
  }
  if (task.lastRunAt) parts.push(`Last ${whenWords(task.lastRunAt, props.now)}`);
  return parts.join(" · ");
}
const whereText = (task) => task.where.appName || task.where.chatTitle || "A chat";
// Where it runs, as a link, where the place names it (`showChat`) and it runs somewhere other than here.
const chatLink = computed(() => props.showChat && opensElsewhere(props.task, props.hereChatId));

/** Its switch pressed (or Pause, Resume or Undo): on or off, once at a time. */
async function toggle(task = props.task) {
  if (busy.value || !switchable(task)) return;
  const on = !switchedOn(task);
  busy.value = true;
  try {
    await switchTask(task, on);
    const changed = switchedTask(task, on);
    tell("changed", changed);
    if (on) tell("notify", doneWords.resumed(task));
    else tell("notify", doneWords.paused(task), resumableByMe(task) ? { label: "Undo", handler: () => toggle(changed) } : undefined);
  } catch (error) {
    tell("failure", error);
  } finally {
    busy.value = false;
  }
}

async function remove() {
  const task = props.task;
  deleting.value = false;
  if (busy.value) return;
  busy.value = true;
  try {
    await deleteTask(task);
    emit("deleted", task.id);
    emit("notify", doneWords.deleted(task));
  } catch (error) {
    emit("failure", error);
  } finally {
    busy.value = false;
  }
}

function open() {
  if (props.task.where.appSlug) emit("open-app", props.task.where.appSlug);
  else emit("open-chat", props.task.where.chatId);
}

const items = () => menuOf(props.task, {
  toggle: () => toggle(),
  open,
  edit: () => emit("edit-routine", { id: props.task.id, name: props.task.name, chatId: props.task.where.chatId }),
  remove: () => { deleting.value = true; }
}, { hereChatId: props.hereChatId });

function openAtPointer(event) {
  pointMenu.value = { drawn: true, open: true, target: [event.clientX, event.clientY] };
}
</script>

<template>
  <li class="mb-set-row mb-tasks__row" :data-task="`${task.kind}:${task.id}`" @contextmenu.prevent="openAtPointer">
    <span class="mb-set-row__text">
      <span class="mb-set-row__label mb-tasks__name">
        <span class="mb-tasks__title">{{ task.name }}</span>
        <span class="mb-tasks__kind">{{ KIND_LABELS[task.kind] }}</span>
        <span v-if="task.state === 'paused'" class="mb-tasks__kind">Paused</span>
      </span>
      <span v-if="task.detail" class="mb-set-row__description mb-tasks__detail">{{ task.detail }}</span>
      <span v-if="chatLink || (showBot && task.bot)" class="mb-set-row__description">
        <button v-if="chatLink" type="button" class="mb-tasks__where" @click="open">
          <v-icon :icon="task.where.appSlug ? '$apps' : '$chat'" size="13" />{{ whereText(task) }}
        </button>
        <template v-if="showBot && task.bot">{{ chatLink ? " · " : "" }}{{ task.bot.name }}</template>
      </span>
      <span class="mb-set-row__description">{{ whenLine(task) }}</span>
      <span v-if="task.why" class="mb-tasks__why"><v-icon icon="$warning" size="13" />{{ task.why }}</span>
    </span>
    <span class="mb-tasks__side">
      <template v-if="showCost">
        <span v-if="costWords(task)" class="mb-tasks__cost" :class="{ 'mb-tasks__cost--none': !task.cost?.nano }">{{ costWords(task) }}</span>
        <span
          v-else
          class="mb-tasks__cost mb-tasks__cost--none"
          title="Only the home's owners and admins, and the person it runs as, see its cost"
          aria-label="Cost not shown: it runs as someone else"
        >—</span>
      </template>
      <v-tooltip :text="switchNote(task)" :disabled="!switchNote(task)" location="top">
        <template #activator="{ props: tipProps }">
          <span v-bind="tipProps">
            <MercbotSwitch
              v-pending="busy"
              :model-value="switchedOn(task)"
              :disabled="!switchable(task)"
              :label="switchLabel(task)"
              @update:model-value="toggle()"
            />
          </span>
        </template>
      </v-tooltip>
      <MercbotMenu location="bottom end" :offset="4">
        <template #activator="{ props: menuProps }">
          <MercbotIconButton v-bind="menuProps" icon="$moreHoriz" :label="`More for ${task.name}`" tone="bare" size="small" />
        </template>
        <template #default="{ menu }">
          <v-list v-bind="menu" density="compact" class="py-1" width="180">
            <v-list-item v-for="item in items()" :key="item.title" min-height="32" class="px-3" role="menuitem" @click="item.run()">
              <span class="mb-tasks__menu" :class="{ 'text-error': item.danger }"><v-icon :icon="item.icon" size="16" />{{ item.title }}</span>
            </v-list-item>
          </v-list>
        </template>
      </MercbotMenu>
    </span>
    <MercbotContextMenu v-if="pointMenu.drawn" v-model="pointMenu.open" :target="pointMenu.target" :items="items()" />
    <MercbotConfirmDialog
      v-model="deleting"
      :title="deleteQuestion(task).title"
      :text="deleteQuestion(task).text"
      :confirm-label="deleteQuestion(task).confirmLabel"
      @confirm="remove"
    />
  </li>
</template>

<style scoped>
.mb-tasks__row {
  align-items: flex-start;
  padding-top: 12px;
  padding-bottom: 12px;
}

.mb-tasks__name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.mb-tasks__title {
  min-width: 0;
  overflow-wrap: anywhere;
}

.mb-tasks__kind {
  padding: 0 6px;
  border-radius: 9px;
  background: rgb(var(--v-theme-surface-container-high));
  font-size: 11px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}

.mb-tasks__detail {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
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

.mb-tasks__why {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 2px;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-error));
}

.mb-tasks__side {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

.mb-tasks__cost {
  min-width: 64px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.mb-tasks__cost--none {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-tasks__menu {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  white-space: nowrap;
}

/* On a phone, its cost and controls go under its words. */
@media (max-width: 599px) {
  .mb-tasks__row {
    flex-wrap: wrap;
    gap: 8px 16px;
  }

  .mb-tasks__side {
    justify-content: flex-end;
    width: 100%;
  }

  .mb-tasks__cost {
    flex: 1;
    text-align: left;
  }
}
</style>
