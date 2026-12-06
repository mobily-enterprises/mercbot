<script setup>
// An on/off switch for settings, everywhere one is (a routine's on a bot's card and an app's tools too): blue when on,
// light grey when off. Disabled, for good or while its change saves, it
// reads as disabled (aria-disabled), looks it and ignores clicks, Space and Enter, but keeps the keyboard's focus: a
// disabled button would drop it to the page as soon as the browser next draws, and Tab would start over from there.
const props = defineProps({
  label: { type: String, required: true },
  disabled: { type: Boolean, default: false }
});
const model = defineModel({ type: Boolean, default: false });

/** A click, or Space or Enter, which a button turns into one: it turns the switch over unless it's disabled. */
function toggle() {
  if (!props.disabled) model.value = !model.value;
}
</script>

<template>
  <button
    type="button"
    role="switch"
    class="mb-toggle"
    :class="{ 'mb-toggle--on': model }"
    :aria-checked="model"
    :aria-label="label"
    :aria-disabled="disabled ? 'true' : undefined"
    @click="toggle"
  >
    <span class="mb-toggle__knob" />
  </button>
</template>

<style scoped>
.mb-toggle {
  position: relative;
  flex: none;
  width: 36px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: rgb(var(--v-theme-surface-container-highest));
  cursor: pointer;
  transition: background 0.15s ease;
}

/* A finger's press lands within 48px of the track (docs/ui-style.md, section 6): a hit area round it, drawn nowhere, so
   the switch looks the same. */
.mb-toggle::before {
  content: "";
  position: absolute;
  inset: -14px -6px;
}

.mb-toggle--on {
  background: rgb(var(--v-theme-link));
}

.mb-toggle:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

/* Disabled, as every control is (docs/ui-style.md, section 1): the track on-surface at 12% and the knob at 38%, its
   place still saying on or off. */
.mb-toggle[aria-disabled="true"] {
  background: rgba(var(--v-theme-on-surface), 0.12);
  cursor: default;
}

.mb-toggle[aria-disabled="true"] .mb-toggle__knob {
  background: rgba(var(--v-theme-on-surface), 0.38);
  box-shadow: none;
}

.mb-toggle__knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-lowest));
  box-shadow: 0 1px 2px rgba(var(--v-theme-shadow), 0.2);
  transition: transform 0.15s ease;
}

.mb-toggle--on .mb-toggle__knob {
  transform: translateX(16px);
}

/* The switch flips without sliding for a person who asks for less motion (docs/ui-style.md, section 8). */
@media (prefers-reduced-motion: reduce) {
  .mb-toggle,
  .mb-toggle__knob {
    transition: none;
  }
}
</style>
