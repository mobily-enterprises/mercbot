<script setup>
import { computed, inject } from "vue";
import AppNode from "./AppNode.vue";
import { ICON_PATHS, partTone } from "./appRuntime.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A `callout` part (D-334): a tinted box around a few words, or around parts (a text, a button), so an app sets
// something apart without CSS of its own. Its container is the tone's Material 3 container role (neutral a surface
// container, primary for a note, success, warning, danger as error), with a leading 24px icon, the tone's own unless
// it names one, and its words in body-medium, which wrap fully. `tone` and `value` are words or formulas (any other
// tone is primary); `content` its parts.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const ICONS = { neutral: "notes", primary: "idea", success: "check", warning: "alert", danger: "alert" };
const tone = computed(() => partTone(runtime, props.node, props.scope, Object.keys(ICONS)));
const icon = computed(() => ICON_PATHS[props.node.icon] || ICON_PATHS[ICONS[tone.value]]);
const words = computed(() => {
  const result = runtime.evaluate(props.node.value, props.scope);
  return result === undefined || result === null ? "" : String(result);
});
</script>

<template>
  <div :class="['app-callout', `app-callout--${tone}`]">
    <v-icon :icon="icon" size="24" aria-hidden="true" />
    <div class="app-callout__body">
      <AppNode v-for="(child, index) in node.content || []" :key="index" :node="child" :path="`${path}/content/${index}`" :scope="scope" />
      <p v-if="!node.content" class="app-callout__text">{{ words }}</p>
    </div>
  </div>
</template>

<style scoped>
.app-callout {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  width: 100%;
  padding: 16px;
  border-radius: 12px;
}
.app-callout--neutral {
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface));
}
.app-callout--primary {
  background: rgb(var(--v-theme-primary-container));
  color: rgb(var(--v-theme-on-primary-container));
}
.app-callout--success {
  background: rgb(var(--v-theme-success-container));
  color: rgb(var(--v-theme-on-success-container));
}
.app-callout--warning {
  background: rgb(var(--v-theme-warning-container));
  color: rgb(var(--v-theme-on-warning-container));
}
.app-callout--danger {
  background: rgb(var(--v-theme-error-container));
  color: rgb(var(--v-theme-on-error-container));
}
/* Its parts stack 8px apart, as a dialog's body does. */
.app-callout__body {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
/* body-medium (14/20), wrapping fully. */
.app-callout__text {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  overflow-wrap: anywhere;
}
</style>
