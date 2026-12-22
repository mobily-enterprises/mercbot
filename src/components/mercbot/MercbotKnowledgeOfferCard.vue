<script setup>
import { computed } from "vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import { useBotKnowledge } from "./useBotKnowledge.js";

// A file dropped on a bot standing in a room (amazing mode, D-322; plan item 30, design P5): offered as its knowledge,
// on the shared frame, so a card in the chat. Nothing is added until the person presses Add; then each file is added as
// the bot card's Knowledge adds one (useBotKnowledge.js), into the bot's own Knowledge folder, and the card closes.
const props = defineProps({
  open: { type: Boolean, required: true },
  // { bot, files }: the bot it was dropped on, and the files.
  offer: { type: Object, default: null }
});
const emit = defineEmits(["close", "failure", "notify"]);
const bot = computed(() => props.offer?.bot || { id: "", name: "" });
const names = computed(() => (props.offer?.files || []).map((file) => file.name));
const { adding, addFiles } = useBotKnowledge({ bot: () => bot.value, tab: computed(() => ""), onFailure: (error) => emit("failure", error) });

async function add() {
  await addFiles(props.offer.files);
  emit("notify", `Added to ${bot.value.name}'s knowledge`);
  emit("close");
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="`Add to ${bot.name}'s knowledge?`" :frame="{ class: 'mb-knowledge-offer' }" @close="emit('close')">
    <p class="mb-knowledge-offer__line">{{ bot.name }} will read {{ names.length === 1 ? "it" : "them" }} and use what's in {{ names.length === 1 ? "it" : "them" }} when it helps.</p>
    <ul class="mb-knowledge-offer__files">
      <li v-for="name in names" :key="name">{{ name }}</li>
    </ul>
    <template #actions>
      <v-btn variant="text" @click="emit('close')">Not now</v-btn>
      <v-btn variant="flat" color="primary" :loading="Boolean(adding)" @click="add">Add</v-btn>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-knowledge-offer__line {
  margin: 0 0 8px;
}

.mb-knowledge-offer__files {
  margin: 0;
  padding-left: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
