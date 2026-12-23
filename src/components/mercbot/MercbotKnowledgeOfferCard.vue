<script setup>
import { computed, shallowRef, watch } from "vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import { useBotKnowledge } from "./useBotKnowledge.js";

// A file dropped on a bot standing in a room (amazing mode, D-322; plan item 30, design P5): offered as its knowledge,
// on the shared frame, so a card in the chat. Nothing is added until the person presses Add; then each file is added as
// the bot card's Knowledge adds one (useBotKnowledge.js), into the bot's own Knowledge folder. It says they were added
// only when they were: every file, and the card closes; some, and it says how many and stays beside the refusal, offering
// only the files left, so Add again never adds one twice; none, and only the refusal is said. While it adds, Add shows it
// working and a second press (a key held, a double tap) adds nothing more.
const props = defineProps({
  open: { type: Boolean, required: true },
  // { bot, files }: the bot it was dropped on, and the files.
  offer: { type: Object, default: null }
});
const emit = defineEmits(["close", "failure", "notify"]);
const bot = computed(() => props.offer?.bot || { id: "", name: "" });
// The files offered and not added yet: a file added leaves it.
const left = shallowRef([]);
watch(() => props.offer, (offer) => {
  left.value = [...(offer?.files || [])];
}, { immediate: true });
const names = computed(() => left.value.map((file) => file.name));
const { addFiles } = useBotKnowledge({ bot: () => bot.value, tab: computed(() => ""), onFailure: (error) => emit("failure", error) });
// True from Add's press until every file has been tried, between one file and the next too.
const working = shallowRef(false);

async function add() {
  if (working.value) return;
  working.value = true;
  const files = left.value;
  const added = [];
  try {
    // One at a time, so the card knows which were added.
    for (const file of files) {
      if (await addFiles([file])) added.push(file);
    }
  } finally {
    working.value = false;
  }
  left.value = files.filter((file) => !added.includes(file));
  if (!added.length) return;
  if (left.value.length) {
    emit("notify", `Added ${added.length} of ${files.length} to ${bot.value.name}'s knowledge`);
    return;
  }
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
      <v-btn variant="flat" color="primary" :loading="working" @click="add">Add</v-btn>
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
