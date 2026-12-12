<script setup>
import { computed, onMounted, ref } from "vue";
import MercbotConfirmDialog from "../mercbot/MercbotConfirmDialog.vue";
import MercbotSwitch from "../mercbot/MercbotSwitch.vue";
import { appsApi, errorText } from "./appsApi.js";

// The Apps section of a bot's Details (D-35): the bot's watches, which anyone who can open their chat can pause or
// remove, and only whoever set one up resumes (`canResume`: it runs as them). Shown only when it has some, or when they
// couldn't be read, to say so with Try again. Which bot builds the home's apps is chosen in Settings → Main bot and
// Builder (D-119); the card shows a Builder chip. A pause,
// resume or remove the server refuses goes to the card as a failure, which the shell reports. One Mercbot paused by
// itself (its table removed, its bot or chat archived, its maker gone) says why under its name, until it's resumed.
// Removing one can't be undone, so it asks first, naming the watch, as deleting a routine does; pausing is the way back.
const props = defineProps({ bot: { type: Object, required: true } });
const emit = defineEmits(["failure"]);
const watches = ref([]);
// The watches couldn't be read: said in place, with Try again, never as a bot with none.
const problem = ref("");
const WHEN = { create: "new records", update: "changes", any: "new records and changes" };

async function load() {
  problem.value = "";
  try {
    watches.value = (await appsApi.watches(props.bot.id)).watches;
  } catch (error) {
    problem.value = errorText(error, "The watches couldn't load.");
  }
}
onMounted(load);

async function toggle(watch) {
  try {
    const { enabled } = await appsApi.setWatch(watch.id, !watch.enabled);
    watch.enabled = enabled;
    // A person switched it: Mercbot's reason for pausing it no longer holds (the server clears it too).
    watch.pausedWhy = null;
  } catch (error) {
    emit("failure", error);
  }
}

// The watch Remove was pressed for, asked about before it goes.
const removing = ref(null);
const question = computed(() => (removing.value
  ? { title: `Remove the watch ${removing.value.name}?`, text: `${props.bot.name} stops watching for good: this can't be undone. Its records stay. To stop it for a while, pause it instead.` }
  : { title: "", text: "" }));
const askRemove = (watch) => {
  removing.value = watch;
};
function confirmRemove() {
  const watch = removing.value;
  removing.value = null;
  return watch ? remove(watch) : undefined;
}

async function remove(watch) {
  try {
    await appsApi.removeWatch(watch.id);
    watches.value = watches.value.filter((entry) => entry.id !== watch.id);
  } catch (error) {
    emit("failure", error);
  }
}
</script>

<template>
  <template v-if="problem">
    <p class="mb-details__section">Watches</p>
    <v-alert type="error" variant="tonal" density="compact">
      {{ problem }}
      <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
    </v-alert>
  </template>
  <template v-else-if="watches.length">
    <p class="mb-details__section">Watches</p>
    <div v-for="watch in watches" :key="watch.id" class="mb-watch" :data-watch="watch.name">
      <div class="mb-watch__text">
        <div>{{ watch.name }}</div>
        <div class="text-on-surface-variant">{{ WHEN[watch.on] }} in {{ watch.table }}{{ watch.condition ? ` when ${watch.condition.slice(1)}` : "" }}</div>
        <div v-if="!watch.enabled && watch.pausedWhy" class="mb-watch__why" data-paused-why>{{ watch.pausedWhy }}</div>
      </div>
      <MercbotSwitch
        :model-value="watch.enabled"
        :disabled="!watch.enabled && !watch.canResume"
        :label="`${watch.enabled ? 'Pause' : 'Resume'} ${watch.name}`"
        @update:model-value="toggle(watch)"
      />
      <v-btn variant="text" size="small" color="error" :aria-label="`Remove ${watch.name}`" @click="askRemove(watch)">Remove</v-btn>
    </div>
    <MercbotConfirmDialog
      :model-value="Boolean(removing)"
      :title="question.title"
      :text="question.text"
      confirm-label="Remove watch"
      @update:model-value="(open) => { if (!open) removing = null; }"
      @confirm="confirmRemove"
    />
  </template>
</template>

<style scoped>
.mb-watch {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.mb-watch__text {
  flex: 1 1 auto;
  min-width: 0;
}
.mb-watch__why {
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
