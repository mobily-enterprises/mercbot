<script setup>
import { computed, inject, onMounted, ref } from "vue";
import MercbotAddAccount from "./MercbotAddAccount.vue";
import MercbotPill from "./MercbotPill.vue";
import { CONNECT_LINE_KEY, NO_CONNECT_LINE } from "./connectLine.js";
import { pluginsApi } from "./pluginsApi.js";

// The one account line in the bot's connect card (amazing mode, D-322, connectLine.js): its app's Add account step
// (MercbotAddAccount.vue, the same as Connect apps' and the explainer's), right in the card, which adds the account and
// signs it in from the card. Its Cancel is the card's Not now (`decline`): the card closes for good, and the bot reads
// that the person said no. An app the card can't connect this way (not connectable yet, or one an owner enters keys for,
// D-93), or one whose catalogue didn't load, keeps the card's Not now and Connect, which opens it as it always has
// (`connect`).
const props = defineProps({
  card: { type: Object, required: true },
  homeName: { type: String, default: "this home" }
});
const emit = defineEmits(["connect", "decline"]);
/** @type {import("./connectLine.js").ConnectLine} */
const line = inject(CONNECT_LINE_KEY, NO_CONNECT_LINE);

const plugin = ref(null);
const inline = computed(() => Boolean(plugin.value) && !plugin.value.soon && !plugin.value.credentials);
const mine = computed(() => line.cardId.value === String(props.card.id));

onMounted(async () => {
  try {
    const { plugins } = await pluginsApi.list();
    plugin.value = plugins.find((entry) => entry.name === props.card.body.app) || null;
  } catch {
    plugin.value = null;
  }
});

function add(choice) {
  return line.add(props.card, { plugin: plugin.value, ...choice });
}
</script>

<template>
  <MercbotAddAccount
    v-if="inline"
    class="mb-connect-line"
    :plugin="plugin"
    :home-name="homeName"
    :busy="mine && line.busy.value"
    :problem="mine ? line.problem.value : ''"
    @add="add"
    cancel-label="Not now"
    @cancel="emit('decline')"
  />
  <div v-else class="mb-connect-line__open">
    <MercbotPill @click="emit('decline')">Not now</MercbotPill>
    <MercbotPill tone="dark" @click="emit('connect')">{{ card.body.button || "Connect" }}</MercbotPill>
  </div>
</template>

<style scoped>
.mb-connect-line {
  margin-top: 4px;
  padding: 0;
}

.mb-connect-line__open {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}
</style>
