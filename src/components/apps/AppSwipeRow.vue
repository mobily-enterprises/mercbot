<script setup>
import { computed, ref, watch } from "vue";
import { swipeMove } from "./appLists.js";

// One row of an app's list (D-165). With `swipes`, a finger swiping it left slides it along and, let go past the
// threshold (appLists.js), asks for the list's swipe; short of it, the row springs back. Only touch swipes: a mouse
// or keyboard has the same action as a button on the row. With reduced motion the row doesn't slide; letting go still
// counts. A tap is the row's click, never one that ended a swipe. A table's row is a `tr`; a list's item (D-167) a
// `div`, which shows what the swipe does as it slides: a coloured layer behind it, the action's icon at its end (its
// `icon` and `label`); let go past the threshold, the row slides out and stays out while its steps run (`holding`), the
// list's motion then closing the rows up as it leaves, or bringing it back if it stays.
const props = defineProps({
  swipes: { type: Boolean, default: false },
  tag: { type: String, default: "tr" },
  icon: { type: String, default: "" },
  label: { type: String, default: "" },
  holding: { type: Boolean, default: false }
});
const emit = defineEmits(["swipe", "click"]);

const offset = ref(0);
const settling = ref(false);
const out = ref(false);
const row = ref(null);
let touch = null;
let swiped = false;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const layered = computed(() => props.swipes && props.tag !== "tr");

function down(event) {
  swiped = false;
  if (!props.swipes || event.pointerType !== "touch") return;
  touch = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: null, passed: false };
  settling.value = false;
}
function move(event) {
  if (!touch || event.pointerId !== touch.id) return;
  const step = swipeMove({ dx: event.clientX - touch.x, dy: event.clientY - touch.y, axis: touch.axis });
  Object.assign(touch, { axis: step.axis, passed: step.passed });
  if (step.axis === "x") swiped = true;
  offset.value = reducedMotion() ? 0 : step.offset;
}
function end(cancelled) {
  if (!touch) return;
  const { passed } = touch;
  touch = null;
  settling.value = true;
  const goes = passed && !cancelled;
  // A list's row that goes slides out of the way and waits there for its steps; anything else springs back.
  out.value = goes && layered.value && !reducedMotion();
  offset.value = out.value ? -(row.value?.offsetWidth || 0) : 0;
  if (goes) emit("swipe");
}
// Its steps done and the row still here (they failed, or put it back): it comes back.
watch(() => props.holding, (holding) => {
  if (holding || !out.value) return;
  out.value = false;
  settling.value = true;
  offset.value = 0;
});
function click(event) {
  if (swiped) {
    swiped = false;
    return;
  }
  emit("click", event);
}
const slide = computed(() => (offset.value ? { transform: `translateX(${offset.value}px)` } : undefined));
</script>

<template>
  <component
    :is="tag"
    v-if="!layered"
    class="app-swipe-row"
    :class="{ 'app-swipe-row--swipes': swipes, 'app-swipe-row--settling': settling }"
    :style="slide"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="end(false)"
    @pointercancel="end(true)"
    @click="click"
  >
    <slot />
  </component>
  <div
    v-else
    class="app-swipe-row app-swipe-row--swipes app-swipe-row--layered"
    :class="{ 'app-swipe-row--moving': offset !== 0 }"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="end(false)"
    @pointercancel="end(true)"
    @click="click"
  >
    <!-- What the swipe does, behind the row: shown only while it slides. -->
    <div v-if="offset !== 0" class="app-swipe-row__action" aria-hidden="true">
      <v-icon v-if="icon" :icon="icon" size="24" />
      <span v-else class="app-swipe-row__label">{{ label }}</span>
    </div>
    <div ref="row" class="app-swipe-row__content" :class="{ 'app-swipe-row--settling': settling }" :style="slide">
      <slot />
    </div>
  </div>
</template>

<style scoped>
/* A swipe across is the row's; a move up or down still scrolls the page. touch-action doesn't apply to a table row
   itself, so its cells carry it (without them the browser takes a sideways move as a scroll and cancels the swipe). */
.app-swipe-row--swipes,
.app-swipe-row--swipes > :slotted(td) {
  touch-action: pan-y;
}
.app-swipe-row--settling {
  transition: transform 200ms cubic-bezier(0.4, 0, 0.2, 1);
}
.app-swipe-row--layered {
  position: relative;
  overflow: hidden;
}
/* Material 3's swipe: the action's colour behind the row, its icon at the end the row uncovers. */
.app-swipe-row__action {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-inline: 24px;
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}
.app-swipe-row__label {
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
}
.app-swipe-row__content {
  position: relative;
}
/* While it slides, the row is opaque over the layer: the surface it sits on. */
.app-swipe-row--moving > .app-swipe-row__content {
  background: rgb(var(--v-theme-surface));
}
@media (prefers-reduced-motion: reduce) {
  .app-swipe-row--settling {
    transition: none;
  }
}
</style>
