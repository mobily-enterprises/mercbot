<script setup>
import { computed } from "vue";
import MercbotChatDetails from "./MercbotChatDetails.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotMemberCard from "./MercbotMemberCard.vue";
import { emitResizeDrag, emitResizeKey } from "./pointerDrag.js";

// The details beside what's shown (D-112, plan 4.2, 4.4): a member's card (one opened beside the chat, a direct chat's
// bot with this chat's computer, or the other person of a chat between two), or Chat details for a room. It carries the
// panel's frame: its width, Close and resizing, by dragging its left edge or, focused, with the left and right arrows.
const props = defineProps({
  width: { type: Number, required: true },
  // { kind: "bot", bot } or { kind: "person", person } for a member's card; null for Chat details.
  member: { type: Object, default: null },
  // The direct chat it's shown from, or null for a card opened beside the chat.
  chat: { type: Object, default: null },
  // The chat's messages the page has: which of its bots are asleep (D-174).
  chatMessages: { type: Array, default: () => [] },
  chats: { type: Array, default: () => [] },
  me: { type: String, default: "" },
  homeName: { type: String, default: "this home" },
  manages: { type: Boolean, default: false },
  teamBots: { type: Array, default: () => [] },
  computerNews: { type: Object, default: () => ({}) },
  mood: { type: String, default: "idle" },
  // A member's card opened beside a chat: an arrow back to the chat's details in place of Close.
  back: { type: Boolean, default: false }
});
const emit = defineEmits([
  "close", "back", "resize", "open-page", "open-chat", "open-member", "message", "command", "changed", "failure", "notify",
  "messages", "edit-routine", "open-computer"
]);

const label = computed(() => {
  if (!props.member) return "Chat details";
  return `${props.member.kind === "bot" ? props.member.bot.name : props.member.person.name}'s card`;
});
const botCommand = (name, args = {}) => emit("command", { name, args: { botId: String(props.member.bot.id), ...args } });
</script>

<template>
  <aside class="mb-details" :style="{ width: `${width}px` }" :aria-label="label">
    <div class="mb-details__top" :class="{ 'mb-details__top--back': back }">
      <MercbotIconButton v-if="back" icon="$arrowBack" label="Back to chat details" @click="emit('back')" />
      <MercbotIconButton v-else icon="$close" label="Close details" @click="emit('close')" />
    </div>
    <MercbotMemberCard
      v-if="member"
      :key="member.kind === 'bot' ? `bot-${member.bot.id}` : `person-${member.person.id}`"
      :member="member"
      :chat="chat"
      :messages="chatMessages"
      :chats="chats"
      :me="me"
      :home-name="homeName"
      :manages="manages"
      :mood="mood"
      :all-bots="teamBots"
      @message="emit('message', $event)"
      @open-chat="emit('open-chat', $event)"
      @open-page="emit('open-page', $event)"
      @changed="emit('changed', $event)"
      @rename="botCommand('renameBot', { name: $event })"
      @archive-bot="botCommand('archiveBot')"
      @unarchive-bot="botCommand('unarchiveBot')"
      @edit-routine="emit('edit-routine', $event)"
      @messages="emit('messages', $event)"
      @open-computer="emit('open-computer', $event)"
      @failure="emit('failure', $event)"
      @notify="(message, action) => emit('notify', message, action)"
      @open-settings="emit('command', { name: 'openSettings', args: typeof $event === 'string' ? { section: $event } : $event })"
    />
    <div v-else-if="chat" class="mb-details__scroll">
      <MercbotChatDetails
        :key="chat.id"
        :chat="chat"
        :messages="chatMessages"
        :me="me"
        :home-name="homeName"
        :manages="manages"
        :computer-news="computerNews"
        @open-member="emit('open-member', $event)"
        @command="emit('command', $event)"
        @open-computer="emit('open-computer', $event)"
        @edit-routine="emit('edit-routine', $event)"
        @open-chat="emit('open-chat', $event)"
        @failure="emit('failure', $event)"
        @notify="(message, action) => emit('notify', message, action)"
        @open-settings="emit('command', { name: 'openSettings', args: $event })"
      />
    </div>

    <div
      class="mb-details__resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize details"
      tabindex="0"
      :aria-valuenow="width"
      @pointerdown.prevent="emitResizeDrag($event, emit)"
      @keydown="emitResizeKey($event, emit)"
    />
  </aside>
</template>

<style scoped>
.mb-details {
  position: relative;
  display: flex;
  flex: none;
  flex-direction: column;
  height: 100%;
  border-left: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-background));
  color: rgb(var(--v-theme-on-background));
}

.mb-details__top {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px 0;
}

.mb-details__top--back {
  justify-content: flex-start;
}

.mb-details__scroll {
  flex: 1;
  min-height: 0;
  padding: 4px 16px 24px;
  overflow-y: auto;
}

.mb-details__resize {
  position: absolute;
  top: 0;
  bottom: 0;
  left: -4px;
  z-index: 2;
  width: 7px;
  cursor: col-resize;
  touch-action: none;
}

.mb-details__resize:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
</style>
