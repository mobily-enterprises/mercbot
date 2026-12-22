<script setup>
import { computed, inject } from "vue";
import { ICON_PATHS } from "./appRuntime.js";
import { localDateTime, storedOf } from "./fieldValues.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A box keeping a screen value of a form field's kind (D-334, screenInputs.js), drawn with the control a form draws that
// field with (AppForm.vue): a date is the date field, a date and time the datetime-local field, shown in the reader's
// own zone and kept as the moment, a yes/no Material 3's checkbox, its box then its label, and a choice a select of the
// box's own options, which can be cleared. What the person chooses goes into the screen value the box is bound to, of
// that value's kind: "YYYY-MM-DD" or "" for a date, the moment or "" for a date and time, true or false, an option's value
// or "" for none chosen.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const stateName = computed(() => String(props.node.bind || "").split(".")[1] || "");
const label = computed(() => String(runtime.evaluate(props.node.label, props.scope) ?? ""));
const kept = computed({
  get: () => {
    const value = runtime.state?.[stateName.value];
    if (props.node.inputType === "yesno") return value === true;
    return props.node.inputType === "datetime" ? localDateTime(value) : (value ?? "");
  },
  set: (next) => {
    if (!runtime.state) return;
    if (props.node.inputType === "yesno") runtime.state[stateName.value] = next === true;
    else if (props.node.inputType === "datetime") runtime.state[stateName.value] = storedOf({ type: "datetime" }, next) ?? "";
    else runtime.state[stateName.value] = next ?? "";
  }
});
const field = computed(() => ({
  label: label.value,
  prependInnerIcon: ICON_PATHS[props.node.icon],
  hint: props.node.hint || undefined,
  persistentHint: Boolean(props.node.hint),
  hideDetails: !props.node.hint,
  variant: "outlined",
  density: "comfortable"
}));
</script>

<template>
  <v-checkbox
    v-if="node.inputType === 'yesno'"
    v-model="kept"
    :label="label"
    :hint="node.hint || undefined"
    :persistent-hint="Boolean(node.hint)"
    :hide-details="!node.hint"
    color="primary"
    class="app-input"
  />
  <!-- readable-check: allow selection-field - data: a choice box's options are part of the app's definition, drawn with the screen -->
  <v-select
    v-else-if="node.inputType === 'choice'"
    v-model="kept"
    v-bind="field"
    :items="node.options || []"
    item-title="label"
    item-value="value"
    clearable
    class="app-input"
  />
  <v-text-field
    v-else
    v-model="kept"
    v-bind="field"
    :type="node.inputType === 'datetime' ? 'datetime-local' : 'date'"
    :suffix="node.suffix || undefined"
    clearable
    class="app-input"
  />
</template>
