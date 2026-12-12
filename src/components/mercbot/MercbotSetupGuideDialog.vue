<script setup>
import { ref, watch } from "vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";

// How to set up an app connected with credentials, provider by provider (an Email account's "How to set it up", plan
// item 14): the steps plugin.json's `credentials.setup` lists for each, the provider's own page beside them. It opens on
// the provider of the address typed (`guess`), or on the first, and one provider's steps show at a time, picked with
// tabs drawn as Mercbot's filter chips (docs/ui-style.md, section 6) and moved between with the arrow keys.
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

// The providers are tabs, as WAI-ARIA's tabs pattern has them: only the one shown is in the Tab order, the arrow keys move
// to the one before or after (round from either end), Home and End to the first and last, each shown as it takes the focus.
const STEPS = { ArrowLeft: -1, ArrowRight: 1 };
function moveTab(event, index) {
  const count = props.plugin.credentials.setup.length;
  const to = event.key === "Home" ? 0 : event.key === "End" ? count - 1 : event.key in STEPS ? (index + STEPS[event.key] + count) % count : -1;
  if (to < 0) return;
  event.preventDefault();
  shown.value = props.plugin.credentials.setup[to].id;
  event.currentTarget.parentElement.children[to]?.focus();
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="`How to set up ${plugin.name}`" :width="640" :frame="{ class: 'mb-setup' }" @close="emit('close')">
    <p class="mb-setup__lead">Pick your provider to see its steps. Each takes a few minutes, once.</p>
    <div class="mb-setup__providers" role="tablist" aria-label="Providers">
      <button
        v-for="(provider, index) in plugin.credentials.setup"
        :key="provider.id"
        type="button"
        role="tab"
        class="mb-filter-chip"
        :class="{ 'mb-filter-chip--chosen': shown === provider.id }"
        :aria-selected="shown === provider.id"
        :tabindex="shown === provider.id ? 0 : -1"
        @click="shown = provider.id"
        @keydown="moveTab($event, index)"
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
/* The dialog's words on the type scale, as its other dialogs' are (docs/ui-style.md, section 2): 13px rows. */
.mb-setup__lead,
.mb-setup__steps {
  font-size: 13px;
  line-height: 18px;
}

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
}
</style>
