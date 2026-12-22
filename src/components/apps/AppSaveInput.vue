<script setup>
import { computed, inject, ref, watch } from "vue";
import { savedValueType, steppedValue } from "@local/apps/shared";
import { sendingBox } from "./appRuntime.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A box setting one stored value (Material 3's text field): "Left", 40, "%". It shows the stored value (`value`, a
// formula over the screen's data) as the data arrives and changes, but never over what the person is typing. On Enter,
// or on leaving it after typing a value other than the stored one, it runs `onSave` with what was typed, as a quick add's
// Enter does (the runtime's `typed`, which the server gives its steps as input.value: a number in a number or money box,
// money in cents), and keeps what was typed, so the box goes on showing the value just saved. A number or money box
// compares by value ("040" is 40), and one left empty goes back to the stored value: it never saves nothing. A save asked
// for while one runs waits for it, then saves what the box holds. A money box shows its cents in units. It has no leading
// icon: its label says what it holds. Its `hint` is the helper text under it and its `suffix` the unit after the value.
// A value the server refused says why under the box, in place of its hint, and keeps what was typed until the person
// types again. With a `step` a number or money box has Material 3's − and + at its ends: a tap saves the value plus or
// minus the step at once, through the same save, so a tap while a save runs waits for it and the box then saves what it
// holds by then, and a refusal is said under it.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const money = computed(() => props.node.inputType === "money");
const numeric = computed(() => savedValueType(props.node) === "double");
/** The stored value as the box shows it: money in units, nothing as empty. */
const stored = computed(() => {
  const value = runtime.evaluate(props.node.value);
  if (value === null || value === undefined || value === "") return "";
  return money.value ? String(Number(value) / 100) : String(value);
});
/** Whether what was typed is the stored value, a number or money box's by value. */
const isStored = (typed) => (numeric.value && typed !== "" && stored.value !== "" ? Number(typed) === Number(stored.value) : typed === stored.value);
const text = ref(stored.value);
const focused = ref(false);
const saving = ref(false);
const problem = ref("");
// `dirty`: the person typed since the box last showed the stored value or saved what it holds; only then does leaving it
// save, and only then is a newer stored value kept out of the box while they are in it, or while a save runs. `refused`:
// what the server refused last, which leaving the box doesn't send again (Enter does). `waiting`: a save asked for while
// one ran (`true` for Enter's, `false` for leaving's), run once that one ends.
let dirty = false;
let refused = null;
let waiting = null;
const showStored = () => {
  text.value = stored.value;
  problem.value = "";
  dirty = false;
};
watch(stored, () => {
  if (!dirty || (!focused.value && !saving.value)) showStored();
});

const typing = (next) => {
  text.value = String(next ?? "");
  problem.value = "";
  dirty = true;
};
const focus = () => {
  focused.value = true;
};
/** Enter saves what was typed when it isn't the stored value; leaving the box (`again` false) only what was typed since. */
async function save(again = true) {
  if (saving.value) {
    waiting = Boolean(waiting) || again;
    return;
  }
  const typed = text.value.trim();
  // An emptied number or money box saves nothing: Enter leaves it be, and leaving it shows the stored value again.
  if (numeric.value && typed === "") return again ? undefined : showStored();
  if (isStored(typed)) dirty = false;
  if (!dirty || (!again && typed === refused)) return;
  saving.value = true;
  try {
    const result = await runtime.run(`${props.path}/onSave`, { typed, refused: (words) => { problem.value = words; refused = typed; } });
    if (result && text.value.trim() === typed) dirty = false;
  } finally {
    saving.value = false;
  }
  if (waiting === null) return;
  const enter = waiting;
  waiting = null;
  await save(enter);
}
/** The box's step, when it has one: a saving number or money box's, above 0. */
const step = computed(() => (numeric.value && Number(props.node.step) > 0 ? Number(props.node.step) : null));
/** − (`sign` -1) or + (1): what the box holds, or the stored value when emptied, moved by the step and saved at once. */
function bump(sign) {
  const base = Number(text.value.trim() === "" ? stored.value || 0 : text.value.trim());
  if (!Number.isFinite(base)) return save();
  typing(String(steppedValue(base, step.value, sign)));
  return save();
}
/** Leaving the box saves what was typed there, when it changed. */
async function leave() {
  focused.value = false;
  await save(false);
}
</script>

<template>
  <v-text-field
    :model-value="text"
    :label="runtime.evaluate(node.label)"
    :type="numeric ? 'number' : 'text'"
    :step="money ? '0.01' : undefined"
    :loading="saving"
    v-bind="sendingBox(node, problem)"
    @update:model-value="typing"
    @update:focused="(now) => (now ? focus() : leave())"
    @keydown.enter.prevent="save()"
  >
    <template v-if="step" #prepend-inner>
      <v-btn icon="$minus" variant="text" size="small" :aria-label="`Decrease ${runtime.evaluate(node.label)}`" @click="bump(-1)" />
    </template>
    <template v-if="step" #append-inner>
      <v-btn icon="$plus" variant="text" size="small" :aria-label="`Increase ${runtime.evaluate(node.label)}`" @click="bump(1)" />
    </template>
  </v-text-field>
</template>
