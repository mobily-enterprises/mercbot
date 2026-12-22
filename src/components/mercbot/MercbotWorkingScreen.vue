<script setup>
import MercbotVncScreen from "./MercbotVncScreen.vue";
import { useSharedScreen } from "./sharedScreen.js";

// The chat's computer, live under the status line while its bots work (D-187, D-197), so the person watches the work
// however far the chat has moved on. Shown only while the computer is awake: work without it shows none. It's the chat's
// one live picture (sharedScreen.js), which the big view takes while it's open.
const props = defineProps({
  chatId: { type: String, required: true }
});
const emit = defineEmits(["open"]);

const { state } = useSharedScreen(() => props.chatId);
</script>

<template>
  <section v-if="state === 'awake'" class="mb-working-screen">
    <div class="mb-working-screen__head">
      <button type="button" class="mb-working-screen__label" @click="emit('open', {})">
        <v-icon icon="$laptop" size="14" />
        <span class="mb-working-screen__name">This chat's computer</span>
        <v-icon icon="$expand" size="16" />
      </button>
      <!-- The small live picture beside the chats, to keep watching while the chat moves on (D-185). -->
      <v-btn variant="text" size="small" class="mb-working-screen__small" @click="emit('open', { small: true })">Watch small</v-btn>
    </div>
    <div class="mb-working-screen__screen">
      <MercbotVncScreen :chat-id="chatId" inline />
    </div>
  </section>
</template>

<style scoped>
.mb-working-screen {
  max-width: 486px;
  margin-top: 8px;
  overflow: hidden;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
}

.mb-working-screen__head {
  display: flex;
  align-items: center;
  padding-right: 6px;
}

.mb-working-screen__small {
  flex: none;
}

.mb-working-screen__label {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 40px;
  padding: 0 14px;
  border: 0;
  background: none;
  font: inherit;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: left;
  cursor: pointer;
}

.mb-working-screen__label:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}

.mb-working-screen__name {
  flex: 1;
}

.mb-working-screen__screen {
  height: 300px;
  background: rgb(var(--v-theme-surface-container-high));
}
</style>
