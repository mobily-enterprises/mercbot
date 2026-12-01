<script setup>
import { computed } from "vue";
import MercbotVncScreen from "./MercbotVncScreen.vue";
import { useComputerStream } from "./computerApi.js";

// A working bot's computer in this chat, live under the status line while it works (D-187), so the person watches it
// work however far the chat has moved on. Shown only while the computer is awake: a bot working without it shows none.
const props = defineProps({
  // The bot working: { id, name }.
  bot: { type: Object, required: true },
  chatId: { type: String, required: true }
});
const emit = defineEmits(["open"]);

const target = computed(() => ({ id: String(props.bot.id), chat: props.chatId }));
const { state } = useComputerStream(target, computed(() => true));
</script>

<template>
  <section v-if="state === 'awake'" class="mb-working-screen">
    <button type="button" class="mb-working-screen__label" @click="emit('open', String(bot.id))">
      <v-icon icon="$laptop" size="14" />
      <span class="mb-working-screen__name">{{ bot.name }}'s computer</span>
      <v-icon icon="$expand" size="16" />
    </button>
    <div class="mb-working-screen__screen">
      <MercbotVncScreen :bot-id="target" awake />
    </div>
  </section>
</template>

<style scoped>
.mb-working-screen {
  max-width: 486px;
  margin-top: 8px;
  overflow: hidden;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 16px;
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

.mb-working-screen__name {
  flex: 1;
}

.mb-working-screen__screen {
  height: 300px;
  background: rgb(var(--v-theme-surface-container-high));
}
</style>
