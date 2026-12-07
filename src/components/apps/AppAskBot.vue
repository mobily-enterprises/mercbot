<script setup>
import MercbotAvatar from "@/components/mercbot/MercbotAvatar.vue";

// "Ask <bot>" in an app's bar (D-147): opens and closes the person's chat with the app's bot beside the app, in the bar
// so it never covers the app's own parts; its dot says the bot has news. The bar's one filled button (D-163: the person,
// 29 Nov, "Ask learner must be WAY MORE EVIDENT"). In a compact window it keeps its avatar and says "Ask" (D-170), its
// name saying whom, so the bar's title has room; on a phone it is 12px in, not 16 (D-168).
const open = defineModel({ type: Boolean, default: false });
defineProps({
  bot: { type: Object, required: true },
  unread: { type: Boolean, default: false },
  compact: { type: Boolean, default: false },
  phone: { type: Boolean, default: false }
});
</script>

<template>
  <v-btn
    color="primary"
    :variant="open ? 'tonal' : 'flat'"
    rounded="pill"
    class="app-ask-bot"
    :class="{ 'app-ask-bot--phone': phone }"
    :active="open"
    :aria-expanded="open ? 'true' : 'false'"
    data-tour="app-ask-bot"
    :aria-label="`Ask ${bot.name}${unread ? ': something new' : ''}`"
    @click="open = !open"
  >
    <v-badge :model-value="unread" dot color="error" offset-x="2" offset-y="2">
      <MercbotAvatar :bot="bot" :size="24" still />
    </v-badge>
    <span class="ms-2">{{ compact ? "Ask" : `Ask ${bot.name}` }}</span>
  </v-btn>
</template>

<style scoped>
.app-ask-bot--phone {
  flex-shrink: 0;
  padding-inline: 12px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}
</style>
