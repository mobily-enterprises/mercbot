<script setup>
import { ref } from "vue";
import { swipeMove } from "./appLists.js";

// One row of an app's list (D-165). With `swipes`, a finger swiping it left slides it along and, let go past the
// threshold (appLists.js), asks for the list's swipe; short of it, the row springs back. Only touch swipes: a mouse
// or keyboard has the same action as a button on the row. With reduced motion the row doesn't slide; letting go still
// counts. A tap is the row's click, never one that ended a swipe. A table's row is a `tr`; a list's item (D-167) a `div`.
const props = defineProps({ swipes: { type: Boolean, default: false }, tag: { type: String, default: "tr" } });
const emit = defineEmits(["swipe", "click"]);

const offset = ref(0);
const settling = ref(false);
let touch = null;
let swiped = false;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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
  offset.value = 0;
  if (passed && !cancelled) emit("swipe");
}
function click(event) {
  if (swiped) {
    swiped = false;
    return;
  }
  emit("click", event);
}
</script>

<template>
  <component
    :is="tag"
    class="app-swipe-row"
    :class="{ 'app-swipe-row--swipes': swipes, 'app-swipe-row--settling': settling }"
    :style="offset ? { transform: `translateX(${offset}px)` } : undefined"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="end(false)"
    @pointercancel="end(true)"
    @click="click"
  >
    <slot />
  </component>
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
@media (prefers-reduced-motion: reduce) {
  .app-swipe-row--settling {
    transition: none;
  }
}
</style>
