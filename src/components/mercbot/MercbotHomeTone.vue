<script setup>
import { computed, onMounted } from "vue";
import { DEFAULT_TONE, TONES, TONE_NOTE, toneLabel, useHomeTone } from "./homeTone.js";

// Settings → General's Tone: how the home's bots talk, one of five levels, Neutral by default. The home's owners choose
// it here, and it is kept as soon as it's chosen; everyone else reads it, and that only owners change it. A bot an owner
// gave its own tone (its card, MercbotBotTone.vue) keeps that one.
const emit = defineEmits(["notify"]);
const { tone, canChange, loadProblem, saving, refusal, load, choose } = useHomeTone();
onMounted(load);

// The level shown chosen: the one saving, while it saves.
const shown = computed(() => saving.value || tone.value);
const current = computed(() => TONES.find((entry) => entry.value === tone.value) || null);

async function pick(value) {
  if (await choose(value)) emit("notify", `Your bots' tone is now ${toneLabel(value)}`);
}
</script>

<template>
  <section aria-labelledby="mb-home-tone-title">
    <p id="mb-home-tone-title" class="mb-set-group">Tone</p>
    <v-alert v-if="!tone && loadProblem" type="error" variant="tonal" density="compact" class="mb-home-tone__failed">
      {{ loadProblem }}
      <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
    </v-alert>
    <div v-else-if="!tone" class="mb-set-card" aria-busy="true" aria-label="Loading the home's tone">
      <v-skeleton-loader type="list-item-two-line" class="mb-home-tone__loading" />
    </div>
    <template v-else>
      <div class="mb-set-card">
        <v-radio-group
          v-if="canChange"
          :model-value="shown"
          class="mb-home-tone__choices"
          aria-labelledby="mb-home-tone-title"
          :readonly="Boolean(saving)"
          :aria-busy="saving ? 'true' : undefined"
          :aria-readonly="saving ? 'true' : undefined"
          hide-details
          @update:model-value="pick"
        >
          <v-radio v-for="entry in TONES" :key="entry.value" :value="entry.value" color="link" class="mb-set-row mb-home-tone__choice">
            <template #label>
              <span class="mb-set-row__text">
                <span class="mb-set-row__label">
                  {{ entry.label }}<span v-if="entry.value === DEFAULT_TONE" class="mb-home-tone__default"> · Default</span>
                </span>
                <span class="mb-set-row__description">{{ entry.hint }}</span>
              </span>
            </template>
          </v-radio>
        </v-radio-group>
        <div v-else class="mb-set-row" data-home-tone>
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">
              {{ current?.label }}<span v-if="tone === DEFAULT_TONE" class="mb-home-tone__default"> · Default</span>
            </span>
            <span class="mb-set-row__description">{{ current?.hint }}</span>
          </span>
        </div>
      </div>
      <div class="mb-home-tone__notes">
        <p v-if="saving" role="status">Saving…</p>
        <p v-else-if="refusal" class="mb-home-tone__refusal" role="alert">{{ refusal }}</p>
        <p>How your bots talk, unless a bot has its own on its card. {{ TONE_NOTE }}</p>
        <p v-if="!canChange">Only the home's owners change it.</p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.mb-home-tone__failed {
  max-width: 636px;
  margin-bottom: 26px;
}

.mb-home-tone__loading {
  background: transparent;
}

.mb-home-tone__choices {
  margin: 0;
}

/* Each level is a row of the card: its radio's 40px target, then its name and what it means. */
.mb-home-tone__choice {
  align-items: center;
  width: 100%;
  min-height: 56px;
  padding: 4px 16px 4px 8px;
}

.mb-home-tone__choice + .mb-home-tone__choice {
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
}

.mb-home-tone__choice :deep(.v-label) {
  flex: 1;
  min-width: 0;
  opacity: 1;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
}

.mb-home-tone__default {
  color: rgb(var(--v-theme-on-surface-variant));
}

/* Under the card, as Settings' captions are (.mb-set-caption): what saving says, then what the tone is for. */
.mb-home-tone__notes {
  max-width: 636px;
  margin: -18px 0 26px;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-home-tone__notes p {
  margin: 0 0 4px;
}

.mb-home-tone__refusal {
  color: rgb(var(--v-theme-error));
}
</style>
