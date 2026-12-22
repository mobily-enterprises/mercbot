<script setup>
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";

// A welcome from Mercbot, as a card in his chat (amazing mode, plan item 13; amazingWelcome.js says what): this device's
// first switch to Amazing!, offering the getting-to-know chat (its line goes into the composer for the person to send),
// or someone arriving by invitation, greeted in the home and told who invited them when that's known.
defineProps({
  // amazingWelcome.js welcomeWords: { kind, title, lines, offer }, or null when none shows.
  welcome: { type: Object, default: null }
});
const emit = defineEmits(["close", "ask"]);
</script>

<template>
  <MercbotDialogFrame :open="Boolean(welcome)" :title="welcome?.title || ''" :width="480" @close="emit('close')">
    <div v-if="welcome" class="mb-welcome-card">
      <p v-for="line in welcome.lines" :key="line" class="mb-welcome-card__line">{{ line }}</p>
    </div>
    <template #actions>
      <template v-if="welcome?.offer">
        <MercbotPill @click="emit('close')">Not now</MercbotPill>
        <MercbotPill tone="dark" @click="emit('ask', welcome.offer)">Let's get to know each other</MercbotPill>
      </template>
      <MercbotPill v-else tone="dark" @click="emit('close')">Thanks!</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-welcome-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mb-welcome-card__line {
  margin: 0;
  font-size: 15px;
  line-height: 22px;
}
</style>
