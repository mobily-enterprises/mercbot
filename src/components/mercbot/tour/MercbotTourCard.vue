<script setup>
import { computed, ref } from "vue";
import MercbotPill from "../MercbotPill.vue";

// The apps tour's coach-mark card (D-278): its step, title, words and buttons, beside the control it shows on a computer
// and at the foot of a phone (`place`, appsTourSteps.js placeCard). A dialog named by its title and described by its
// words, but not modal: the page around it stays usable, so the person can use the control it shows. It takes the focus
// itself (`focus`) at each card; a polite live region says each one.
const props = defineProps({
  // appsTourSteps.js cardFor's, or its OFFER: { title, body, buttons: [{ label, action, kind }] }.
  card: { type: Object, required: true },
  counter: { type: String, default: "" },
  announcement: { type: String, default: "" },
  // { left, top } on a computer, { bottom } on a phone, in px.
  place: { type: Object, required: true },
  phone: { type: Boolean, default: false }
});
const emit = defineEmits(["act"]);

const element = ref(null);
const style = computed(() => Object.fromEntries(Object.entries(props.place).map(([side, value]) => [side, `${value}px`])));
const skips = computed(() => props.card.buttons.filter((button) => button.kind === "skip"));
const others = computed(() => props.card.buttons.filter((button) => button.kind === "text"));
const main = computed(() => props.card.buttons.find((button) => button.kind === "main") || null);

/** The card takes the focus, without scrolling the page to it. */
function focus() {
  element.value?.focus({ preventScroll: true });
}
defineExpose({ focus, element });
</script>

<template>
  <div
    ref="element"
    role="dialog"
    aria-modal="false"
    aria-labelledby="mb-tour-card-title"
    aria-describedby="mb-tour-card-body"
    tabindex="-1"
    class="mb-tour-card"
    :class="{ 'mb-tour-card--phone': phone }"
    :style="style"
  >
    <p v-if="counter" class="mb-tour-card__count">{{ counter }}</p>
    <h2 id="mb-tour-card-title" class="mb-tour-card__title">{{ card.title }}</h2>
    <p id="mb-tour-card-body" class="mb-tour-card__body">{{ card.body }}</p>
    <div class="mb-tour-card__actions">
      <v-btn v-for="button in skips" :key="button.action" variant="text" size="small" class="mb-tour-card__skip" @click="emit('act', button.action)">{{ button.label }}</v-btn>
      <span class="mb-tour-card__gap" />
      <v-btn v-for="button in others" :key="button.action" variant="text" size="small" @click="emit('act', button.action)">{{ button.label }}</v-btn>
      <MercbotPill v-if="main" tone="dark" @click="emit('act', main.action)">{{ main.label }}</MercbotPill>
    </div>
  </div>
  <div class="mb-tour-card__said" aria-live="polite">{{ announcement }}</div>
</template>

<style scoped>
/* A card (docs/ui-style.md): surface, a 1px outline-variant border, 12px corners, the popover shadow, 16px in. */
.mb-tour-card {
  position: fixed;
  z-index: 1001;
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 320px;
  padding: 16px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: var(--mb-shadow-popover);
  animation: mb-tour-card-in 150ms cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-tour-card:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

/* On a phone, a bottom card across the screen, clear of the home bar. */
.mb-tour-card--phone {
  left: 16px;
  right: 16px;
  width: auto;
  margin-bottom: env(safe-area-inset-bottom);
}

.mb-tour-card__count {
  margin: 0;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-tour-card__title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 20px;
}

.mb-tour-card__body {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
}

.mb-tour-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 6px;
}

.mb-tour-card__gap {
  flex: 1 1 auto;
}

.mb-tour-card__skip {
  margin-inline-start: -8px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* Said to a screen reader, not shown. */
.mb-tour-card__said {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

@keyframes mb-tour-card-in {
  from {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mb-tour-card {
    animation: none;
  }
}
</style>
