<script setup>
import { computed, inject } from "vue";
import { FIELD_REFERENCE, ICON_PATHS, dayText, isDay, partTone, recordSource, showValue } from "./appRuntime.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A `focus` part: the screen's one focal point, a tile in its tone's Material 3 container (primary by default; warning
// is warning-container with the clock before the value, as a warning chip has it, so a fact a list says in amber is
// amber on its page too; success is success-container with a check before the value; danger is error-container with
// an alert icon; neutral is surface-container-high), the value in display-small
// over its label (label-large), both in the container's own text colour. Full width on a phone, 360px at most wider.
// `tone` is a word or a formula giving one; any other tone is primary.
const props = defineProps({
  node: { type: Object, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const tone = computed(() => partTone(runtime, props.node, props.scope, ["success", "warning", "danger", "neutral"]));
// A plain reference to a record's field shows by the field's type (money as money), anything else as it evaluates.
const value = computed(() => {
  const source = recordSource(runtime, props.node.value);
  const key = FIELD_REFERENCE.exec(String(props.node.value || ""))?.[1];
  const field = key && source?.record ? source.table?.fields.find((entry) => entry.key === key) : null;
  if (field) return showValue(field, source.record[key]);
  const result = runtime.evaluate(props.node.value, props.scope);
  if (result === undefined || result === null || result === "") return "—";
  return isDay(result) ? dayText(result) : String(result);
});
const label = computed(() => String(runtime.evaluate(props.node.label, props.scope) ?? ""));
</script>

<template>
  <div :class="['app-focus', `app-focus--${tone}`]">
    <div class="app-focus__value">
      <v-icon v-if="tone === 'danger'" :icon="ICON_PATHS.alert" size="32" aria-hidden="true" />
      <v-icon v-else-if="tone === 'warning'" :icon="ICON_PATHS.clock" size="32" aria-hidden="true" />
      <v-icon v-else-if="tone === 'success'" :icon="ICON_PATHS.check" size="32" aria-hidden="true" />
      <span>{{ value }}</span>
    </div>
    <div class="app-focus__label">{{ label }}</div>
  </div>
</template>

<style scoped>
.app-focus {
  width: 100%;
  max-width: 360px;
  padding: 20px;
  border-radius: 16px;
}
.app-focus--primary {
  background: rgb(var(--v-theme-primary-container));
  color: rgb(var(--v-theme-on-primary-container));
}
.app-focus--success {
  background: rgb(var(--v-theme-success-container));
  color: rgb(var(--v-theme-on-success-container));
}
.app-focus--warning {
  background: rgb(var(--v-theme-warning-container));
  color: rgb(var(--v-theme-on-warning-container));
}
.app-focus--danger {
  background: rgb(var(--v-theme-error-container));
  color: rgb(var(--v-theme-on-error-container));
}
.app-focus--neutral {
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface));
}
.app-focus__value {
  display: flex;
  align-items: center;
  gap: 8px;
  /* display-small (36/44 at 400). */
  font-size: 36px;
  line-height: 44px;
  overflow-wrap: anywhere;
}
/* label-large (14/20, at this guide's 600). */
.app-focus__label {
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
}
</style>
