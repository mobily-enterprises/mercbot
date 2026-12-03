<script setup>
import { computed } from "vue";
import MercbotVncScreen from "./MercbotVncScreen.vue";
import { useComputerStream } from "./computerApi.js";

// The chat's computer, live under the status line while its bots work (D-187, D-197), so the person watches the work
// however far the chat has moved on. Shown only while the computer is awake: work without it shows none.
const props = defineProps({
  chatId: { type: String, required: true }
});
const emit = defineEmits(["open"]);

const { state } = useComputerStream(computed(() => props.chatId), computed(() => true));
</script>

<template>
  <section v-if="state === 'awake'" class="mb-working-screen">
    <button type="button" class="mb-working-screen__label" @click="emit('open')">
      <v-icon icon="$laptop" size="14" />
      <span class="mb-working-screen__name">This chat's computer</span>
      <v-icon icon="$expand" size="16" />
    </button>
    <div class="mb-working-screen__screen">
      <MercbotVncScreen :chat-id="chatId" awake />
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
