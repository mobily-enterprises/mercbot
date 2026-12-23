<script setup>
import { computed, inject } from "vue";
import { ICON_PATHS, partTone } from "./appRuntime.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A `notice` part: a full-width tonal banner for what a person should know, in the chip's tones. Its container is the
// tone's Material 3 container role (neutral a surface container, primary for a note, success, warning, danger as
// error), with a leading 24px icon that carries the meaning too (notes, an idea, a check, an alert), an optional title
// (title-small) and its text (body-medium), which wraps fully. Danger is announced as an alert, the others as a status.
// `tone`, `title` and `text` are words or formulas; any other tone (a chip's colour names) is primary.
const props = defineProps({
  node: { type: Object, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const ICONS = { neutral: "notes", primary: "idea", success: "check", warning: "alert", danger: "alert" };
const tone = computed(() => partTone(runtime, props.node, props.scope, Object.keys(ICONS)));
const said = (setting) => {
  const result = runtime.evaluate(setting, props.scope);
  return result === undefined || result === null ? "" : String(result);
};
const title = computed(() => said(props.node.title));
const text = computed(() => said(props.node.text));
</script>

<template>
  <div :class="['app-notice', `app-notice--${tone}`]" :role="tone === 'danger' ? 'alert' : 'status'">
    <v-icon :icon="ICON_PATHS[ICONS[tone]]" size="24" aria-hidden="true" />
    <div class="app-notice__words">
      <p v-if="title" class="app-notice__title">{{ title }}</p>
      <p class="app-notice__text">{{ text }}</p>
    </div>
  </div>
</template>

<style scoped>
.app-notice {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  width: 100%;
  padding: 16px;
  border-radius: 12px;
}
.app-notice--neutral {
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface));
}
.app-notice--primary {
  background: rgb(var(--v-theme-primary-container));
  color: rgb(var(--v-theme-on-primary-container));
}
.app-notice--success {
  background: rgb(var(--v-theme-success-container));
  color: rgb(var(--v-theme-on-success-container));
}
.app-notice--warning {
  background: rgb(var(--v-theme-warning-container));
  color: rgb(var(--v-theme-on-warning-container));
}
.app-notice--danger {
  background: rgb(var(--v-theme-error-container));
  color: rgb(var(--v-theme-on-error-container));
}
.app-notice__words {
  flex: 1 1 0;
  min-width: 0;
}
.app-notice__words p {
  margin: 0;
}
/* title-small (14/20, at this guide's 600) over the text, body-medium (14/20). */
.app-notice__title {
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
}
.app-notice__text {
  font-size: 14px;
  line-height: 20px;
  overflow-wrap: anywhere;
}
</style>
