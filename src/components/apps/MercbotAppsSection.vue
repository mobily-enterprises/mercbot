<script setup>
import { onMounted, ref } from "vue";
import { appsApi } from "./appsApi.js";

// The Apps section of a bot's Details (D-35): the bot's watches, which anyone who can open their chat can pause or
// remove, and only whoever set one up resumes (`canResume`: it runs as them). Shown only when it has some. Which bot
// builds the home's apps is chosen in Settings → Main bot and Builder (D-119); the card shows a Builder chip. A pause,
// resume or remove the server refuses goes to the card as a failure, which the shell reports. One Mercbot paused by
// itself (its table removed, its bot or chat archived, its maker gone) says why under its name, until it's resumed.
const props = defineProps({ bot: { type: Object, required: true } });
const emit = defineEmits(["failure"]);
const watches = ref([]);
const WHEN = { create: "new records", update: "changes", any: "new records and changes" };

onMounted(async () => {
  watches.value = (await appsApi.watches(props.bot.id).catch(() => ({ watches: [] }))).watches;
});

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
  <template v-if="watches.length">
    <p class="mb-details__section">Watches</p>
    <div v-for="watch in watches" :key="watch.id" class="mb-watch" :data-watch="watch.name">
      <div class="mb-watch__text">
        <div>{{ watch.name }}</div>
        <div class="text-on-surface-variant">{{ WHEN[watch.on] }} in {{ watch.table }}{{ watch.condition ? ` when ${watch.condition.slice(1)}` : "" }}</div>
        <div v-if="!watch.enabled && watch.pausedWhy" class="mb-watch__why" data-paused-why>{{ watch.pausedWhy }}</div>
      </div>
      <v-switch
        :model-value="watch.enabled"
        :disabled="!watch.enabled && !watch.canResume"
        color="primary"
        density="compact"
        inset
        hide-details
        :aria-label="`${watch.enabled ? 'Pause' : 'Resume'} ${watch.name}`"
        @update:model-value="toggle(watch)"
      />
      <v-btn variant="text" size="small" color="error" @click="remove(watch)">Remove</v-btn>
    </div>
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
