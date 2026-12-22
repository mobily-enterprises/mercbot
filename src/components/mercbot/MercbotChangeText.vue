<script setup>
import { computed } from "vue";
import { changeRows } from "./hireCard.js";

// The text a choice card asks the person to approve (its `body.change`): a change of text as it is and as it would be (a
// bot's own instructions, D-95), each text the definition of its term, Before or After, as a screen reader pairs them;
// or text going into a bot's knowledge (add_knowledge), which replaces nothing: which bot's, and the text alone.
const props = defineProps({
  body: { type: Object, required: true },
  // Whether the card is answered: its texts are then read, no longer decided.
  answered: { type: Boolean, default: false }
});
const rows = computed(() => changeRows(props.body));
</script>

<template>
  <dl class="mb-choice__change" :class="{ 'mb-choice__change--answered': answered }">
    <template v-for="row in rows" :key="row.label">
      <dt class="mb-choice__change-label">{{ row.label }}</dt>
      <dd class="mb-choice__change-text" :class="{ 'mb-choice__change-text--none': !row.text }">{{ row.text || "None" }}</dd>
    </template>
  </dl>
</template>

<style scoped>
.mb-choice__change {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 12px 0 0;
}

.mb-choice__change-label {
  margin: 4px 0 0;
  font-size: 12px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* A long text scrolls inside its box rather than making the card pages long. */
.mb-choice__change-text {
  max-height: 200px;
  margin: 0;
  overflow-y: auto;
  padding: 8px 10px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 8px;
  font-size: 14px;
  line-height: 20px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.mb-choice__change-text--none,
.mb-choice__change--answered .mb-choice__change-text {
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
