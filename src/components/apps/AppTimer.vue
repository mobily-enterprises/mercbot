<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { timerReading, timerWords } from "@local/apps/shared";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A `timer` part (D-334): a clock counting up from `from` or down to `to`, held still at `stop`, over its label. It
// ticks once a second while the screen shows it and its tab is seen, asking the server nothing: a hidden tab sets no
// ticks, and coming back reads the time afresh, so it catches up at once. A countdown that reaches its moment, a timer
// stopped or not started yet, sets none either. Its digits are headline-large in tabular figures, so they don't jump.
const props = defineProps({
  node: { type: Object, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const now = ref(Date.now());
const reading = computed(() => {
  const moment = (key) => runtime.evaluate(props.node[key], props.scope);
  return timerReading({ from: moment("from"), to: moment("to"), stop: moment("stop"), down: props.node.to !== undefined }, now.value);
});
const shows = computed(() => timerWords(reading.value.seconds));
const label = computed(() => String(runtime.evaluate(props.node.label, props.scope) ?? ""));

let ticking = null;
const seen = () => typeof document === "undefined" || document.visibilityState !== "hidden";
function stopTicking() {
  clearInterval(ticking);
  ticking = null;
}
// Ticks only while it counts and is seen; each start reads the time first.
function tickWhileSeen() {
  stopTicking();
  now.value = Date.now();
  if (reading.value.state !== "running" || !seen()) return;
  ticking = setInterval(() => {
    now.value = Date.now();
    if (reading.value.state !== "running") stopTicking();
  }, 1000);
}
onMounted(() => {
  document.addEventListener("visibilitychange", tickWhileSeen);
  tickWhileSeen();
});
// A Start or Stop pressed on the screen changes the moments it reads.
watch(() => reading.value.state, (state) => {
  if (state === "running" && !ticking) tickWhileSeen();
});
onBeforeUnmount(() => {
  stopTicking();
  document.removeEventListener("visibilitychange", tickWhileSeen);
});
</script>

<template>
  <div class="app-timer" role="timer" :aria-label="label || 'Timer'">
    <div v-if="label" class="app-timer__label">{{ label }}</div>
    <div class="app-timer__time">{{ shows }}</div>
  </div>
</template>

<style scoped>
.app-timer {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
/* label-large (14/20, at this guide's 600), in on-surface-variant. */
.app-timer__label {
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}
/* headline-large (32/40 at 400), its figures all one width. */
.app-timer__time {
  font-size: 32px;
  line-height: 40px;
  font-variant-numeric: tabular-nums;
}
</style>
