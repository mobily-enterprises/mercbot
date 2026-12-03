<script setup>
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotChatAvatar from "./MercbotChatAvatar.vue";
import MercbotSidebarRow from "./MercbotSidebarRow.vue";
import { initialsOf } from "./messageAuthors.js";

// One row of the sidebar's list (MercbotChatList.vue), with its face: a bot's (`bot`, with its mood), a chat's (`chat`:
// its members, or its one bot with its mood), or a person's initials (`person`), and the field for its name while it's
// renamed. What it shows comes as props the list works out, and its events are declared, so when the list is drawn
// again (a hover, one bot's mood, a chat opened) only the rows whose props changed are drawn again, never every row of
// a long list (Speed pass). The row itself is MercbotSidebarRow.
defineProps({
  label: { type: String, required: true },
  name: { type: String, required: true },
  detail: { type: String, default: "" },
  tip: { type: String, default: "" },
  kindIcon: { type: String, default: "" },
  kindLabel: { type: String, default: "" },
  pinned: { type: Boolean, default: false },
  selected: { type: Boolean, default: false },
  switching: { type: Boolean, default: false },
  dragging: { type: Boolean, default: false },
  faded: { type: Boolean, default: false },
  hint: { type: [String, Number], default: "" },
  draft: { type: Boolean, default: false },
  typing: { type: String, default: "" },
  waiting: { type: String, default: "" },
  mentioned: { type: Boolean, default: false },
  unread: { type: Boolean, default: false },
  draggable: { type: String, default: undefined },
  chat: { type: Object, default: null },
  bot: { type: Object, default: null },
  person: { type: String, default: "" },
  me: { type: String, default: "" },
  mood: { type: String, default: "idle" },
  still: { type: Boolean, default: false },
  renaming: { type: Boolean, default: false },
  renameValue: { type: String, default: "" },
  renamePlaceholder: { type: String, default: undefined }
});
const emit = defineEmits([
  "click", "contextmenu", "mouseenter", "mouseleave", "dragstart", "dragenter", "dragend",
  "update:renameValue", "rename-keydown", "rename-commit"
]);
</script>

<template>
  <MercbotSidebarRow
    :label="label"
    :name="name"
    :detail="detail"
    :tip="tip"
    :kind-icon="kindIcon"
    :kind-label="kindLabel"
    :pinned="pinned"
    :selected="selected"
    :switching="switching"
    :dragging="dragging"
    :faded="faded"
    :hint="hint"
    :draft="draft"
    :typing="typing"
    :waiting="waiting"
    :mentioned="mentioned"
    :unread="unread"
    :draggable="draggable"
    @click="emit('click', $event)"
    @contextmenu="emit('contextmenu', $event)"
    @mouseenter="emit('mouseenter', $event)"
    @mouseleave="emit('mouseleave', $event)"
    @dragstart="emit('dragstart', $event)"
    @dragenter="emit('dragenter', $event)"
    @dragend="emit('dragend', $event)"
  >
    <MercbotAvatar v-if="bot" :bot="bot" :size="24" :state="mood" :still="still" />
    <MercbotChatAvatar v-else-if="chat" :chat="chat" :me="me" :size="24" :state="mood" :still="still" />
    <span v-else class="mb-face" aria-hidden="true">{{ initialsOf(person) }}</span>
    <template v-if="renaming" #name>
      <input
        :value="renameValue"
        class="mb-inline-name"
        aria-label="Chat name"
        :placeholder="renamePlaceholder"
        @input="emit('update:renameValue', $event.target.value)"
        @click.stop
        @keydown="emit('rename-keydown', $event)"
        @blur="emit('rename-commit')"
      >
    </template>
  </MercbotSidebarRow>
</template>

<style scoped>
/* A person's face in People: their initials. */
.mb-face {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-highest));
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 11px;
  font-weight: 600;
}

.mb-inline-name {
  width: 100%;
  padding: 0 4px;
  border: 1px solid rgb(var(--v-theme-outline));
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  font-size: 15px;
}

.mb-inline-name:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}
</style>
