<script setup>
import { ref, watch } from "vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";

// How to set up an app connected with credentials, provider by provider (an Email account's "How to set it up", plan
// item 14): the steps plugin.json's `credentials.setup` lists for each, the provider's own page beside them. It opens on
// the provider of the address typed (`guess`), or on the first, and one provider's steps show at a time.
const props = defineProps({
  open: { type: Boolean, required: true },
  plugin: { type: Object, required: true },
  guess: { type: String, required: true }
});
const emit = defineEmits(["close"]);

const shown = ref("");
watch(() => props.open, (open) => {
  if (open) shown.value = props.guess || props.plugin.credentials.setup[0]?.id || "";
}, { immediate: true });
</script>

<template>
  <MercbotDialogFrame :open="open" :title="`How to set up ${plugin.name}`" :width="640" :frame="{ class: 'mb-setup' }" @close="emit('close')">
    <p class="mb-setup__lead">Pick your provider to see its steps. Each takes a few minutes, once.</p>
    <div class="mb-setup__providers" role="tablist" aria-label="Providers">
      <button
        v-for="provider in plugin.credentials.setup"
        :key="provider.id"
        type="button"
        role="tab"
        class="mb-setup__provider"
        :class="{ 'mb-setup__provider--on': shown === provider.id }"
        :aria-selected="shown === provider.id"
        @click="shown = provider.id"
      >
        {{ provider.name }}
      </button>
    </div>
    <template v-for="provider in plugin.credentials.setup" :key="provider.id">
      <section v-if="shown === provider.id" class="mb-setup__steps" role="tabpanel" :aria-label="provider.name">
        <ol v-if="provider.steps.length > 1">
          <li v-for="(stepWords, index) in provider.steps" :key="index">{{ stepWords }}</li>
        </ol>
        <p v-else>{{ provider.steps[0] }}</p>
        <a v-if="provider.link" class="mb-setup__link" :href="provider.link.url" target="_blank" rel="noopener">
          {{ provider.link.label }}
          <v-icon icon="$openInNew" size="16" />
        </a>
      </section>
    </template>
    <template #actions>
      <MercbotPill tone="dark" @click="emit('close')">Done</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-setup__lead {
  margin: 0 0 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-setup__providers {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}

.mb-setup__provider {
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 8px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface-variant));
  font: inherit;
  font-size: 0.875rem;
  cursor: pointer;
}

.mb-setup__provider--on {
  border-color: transparent;
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}

.mb-setup__provider:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.mb-setup__steps ol {
  margin: 0;
  padding-left: 20px;
}

.mb-setup__steps li + li {
  margin-top: 8px;
}

.mb-setup__steps p {
  margin: 0;
}

.mb-setup__link {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  margin-top: 16px;
  color: rgb(var(--v-theme-primary));
}
</style>
