<script setup>
import { computed, onMounted, ref } from "vue";
import MercbotSettingsSelect from "./MercbotSettingsSelect.vue";
import { saidByServer } from "./accountApi.js";
import { botsApi } from "./botsApi.js";
import { HOME_TONE, TONES, TONE_NOTE, toneLabel, useHomeTone } from "./homeTone.js";

// A bot's card's Tone: the home's (Settings → General), or one of the five levels for this bot alone. The home's owners
// choose it here (PATCH bots/:id { tone: "home" | level }); everyone else reads it. The bot's next reply takes it.
const props = defineProps({
  bot: { type: Object, required: true }
});
// `changed`: the bot as kept, for the team's list.
const emit = defineEmits(["changed", "notify"]);
const homeTone = useHomeTone();
onMounted(homeTone.load);

const FOLLOWS = HOME_TONE;
// The home's level: as read here, else as the bot's list says a bot that follows the home has it.
const homeLevel = computed(() => homeTone.tone.value || (props.bot.tone == null ? props.bot.toneEffective : "") || "");
const sameAsHome = computed(() => (homeLevel.value ? `Same as the home (${toneLabel(homeLevel.value)})` : "Same as the home"));
const options = computed(() => [{ value: FOLLOWS, label: sameAsHome.value }, ...TONES.map(({ value, label }) => ({ value, label }))]);

const saving = ref("");
const refusal = ref("");
const kept = computed(() => props.bot.tone || FOLLOWS);
// The choice shown: the one saving, while it saves.
const shown = computed(() => saving.value || kept.value);
const meaning = computed(() => {
  const level = shown.value === FOLLOWS ? homeLevel.value : shown.value;
  return TONES.find((entry) => entry.value === level)?.hint || "";
});
const canChange = computed(() => homeTone.canChange.value && !props.bot.archivedAt);
const nameOf = (value) => options.value.find((option) => option.value === value)?.label || "";

/** Keeps `value` for the bot, once at a time: a choice while one saves sends nothing. */
async function choose(value) {
  if (saving.value || !canChange.value || value === kept.value) return;
  saving.value = value;
  refusal.value = "";
  try {
    const { bot } = await botsApi.update(props.bot.id, { tone: value });
    emit("changed", bot);
    emit("notify", value === FOLLOWS ? `${props.bot.name} follows the home's tone` : `${props.bot.name}'s tone is now ${toneLabel(value)}`);
  } catch (error) {
    refusal.value = saidByServer(error, "The tone couldn't be changed. Try again.");
  } finally {
    saving.value = "";
  }
}
</script>

<template>
  <section class="mb-bot-tone" aria-labelledby="mb-bot-tone-title">
    <p id="mb-bot-tone-title" class="mb-bot-tone__title">Tone</p>
    <!-- The choice across the card, what it means under it: side by side, a long meaning squeezed the choice. -->
    <div class="mb-bot-tone__row">
      <MercbotSettingsSelect
        v-if="canChange"
        :model-value="shown"
        :options="options"
        :label="`${bot.name}'s tone`"
        :width="260"
        @update:model-value="choose"
      />
      <span v-else class="mb-bot-tone__value" data-bot-tone>{{ nameOf(kept) }}</span>
      <span class="mb-bot-tone__meaning">{{ meaning }}</span>
    </div>
    <p v-if="saving" class="mb-bot-tone__note" role="status">Saving…</p>
    <p v-else-if="refusal" class="mb-bot-tone__note mb-bot-tone__refusal" role="alert">{{ refusal }}</p>
    <p class="mb-bot-tone__note">{{ TONE_NOTE }}<template v-if="!canChange"> Only the home's owners change it.</template></p>
  </section>
</template>

<style scoped>
/* Set apart from Instructions above and Knowledge below, as the card's sections are. */
.mb-bot-tone {
  margin: 22px 0;
}

.mb-bot-tone__title {
  margin: 0 0 8px;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-bot-tone__row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
}

.mb-bot-tone__row :deep(.mb-select) {
  width: 100%;
  max-width: none;
}

.mb-bot-tone__row :deep(.mb-select__value) {
  flex: 1;
  text-align: start;
}

.mb-bot-tone__meaning {
  min-width: 0;
  font-size: 13px;
  line-height: 18px;
}

.mb-bot-tone__value {
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-bot-tone__note {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-bot-tone__refusal {
  color: rgb(var(--v-theme-error));
}
</style>
