<script setup>
import { computed } from "vue";
import { lifeLeft } from "./appLife.js";

// A list item's life indicator (D-171), its leading part: Material 3's circular progress indicator at the size of a
// list's leading avatar (40px), a 4px ring whose arc is the share of life the thing has left, starting at twelve o'clock
// and running clockwise, with round ends and a 4px gap between the arc and the rest of the ring (its track), as Material
// 3's current indicators draw them. Its colour is its band's, from its days left (appLife.js): green, amber, then the
// scheme's error red on its last day and the day before, when its arc is at least a short one. Past its life it is the
// heaviest mark on screen: a full `error` disc with an `on-error` "!". Without a clock it is the scheme's outline, no
// arc. The words beside it say the same (AppList), so the ring is hidden from screen readers. A change (opened, a day
// gone) runs the arc and its track to their new lengths in 500ms on Material 3's emphasized easing, and their colours in
// 200ms; with reduced motion they jump.
const props = defineProps({
  // { color, ring, track, mark, used, band } from the app's life scale.
  shade: { type: Object, required: true }
});

const RADIUS = 17;
const STROKE = 4;
const GAP = 4;
const ROUND = 2 * Math.PI * RADIUS;
/** The past disc covers the ring's whole footprint: its radius and half its stroke. */
const DISC = RADIUS + STROKE / 2;

const left = computed(() => lifeLeft(props.shade));
const past = computed(() => props.shade.band === "past");
const none = computed(() => props.shade.used === null);
// A stretch of the ring from `start` along `length`, its round ends inside it: a dash of the circle's stroke.
const stretch = (start, length) => ({ "stroke-dasharray": `${Math.max(0.01, length - STROKE).toFixed(2)} ${ROUND.toFixed(2)}`, "stroke-dashoffset": (-(start + STROKE / 2)).toFixed(2) });
const arcLength = computed(() => (left.value === null ? 0 : left.value * ROUND));
const arc = computed(() => {
  if (!arcLength.value) return null;
  return left.value >= 1 ? { "stroke-dasharray": `${ROUND.toFixed(2)} 0`, "stroke-dashoffset": "0" } : stretch(0, arcLength.value);
});
const track = computed(() => {
  if (!arcLength.value) return { "stroke-dasharray": `${ROUND.toFixed(2)} 0`, "stroke-dashoffset": "0" };
  const length = ROUND - arcLength.value - 2 * GAP;
  return length > STROKE ? stretch(arcLength.value + GAP, length) : null;
});
</script>

<template>
  <div
    class="app-life"
    :class="{ 'app-life--past': past, 'app-life--none': none }"
    :style="{ '--app-life-color': shade.color, '--app-life-ring': shade.ring, '--app-life-track': shade.track, ...(shade.mark ? { '--app-life-mark': shade.mark } : {}) }"
    :data-left="left ?? 'none'"
    :data-band="shade.band ?? 'none'"
  >
    <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true" focusable="false">
      <template v-if="past">
        <circle class="app-life__disc" cx="20" cy="20" :r="DISC" />
        <g class="app-life__mark">
          <line x1="20" y1="11.5" x2="20" y2="22" />
          <circle cx="20" cy="27.5" r="2" />
        </g>
      </template>
      <g v-else transform="rotate(-90 20 20)">
        <circle v-if="track" class="app-life__track" cx="20" cy="20" :r="RADIUS" :style="track" />
        <circle v-if="arc" class="app-life__arc" cx="20" cy="20" :r="RADIUS" :style="arc" />
      </g>
    </svg>
  </div>
</template>

<style scoped>
.app-life {
  display: inline-flex;
  flex: 0 0 auto;
  width: 40px;
  height: 40px;
}
.app-life__track,
.app-life__arc {
  fill: none;
  stroke-width: 4px;
  stroke-linecap: round;
  transition: stroke-dasharray 500ms cubic-bezier(0.2, 0, 0, 1), stroke-dashoffset 500ms cubic-bezier(0.2, 0, 0, 1), stroke 200ms linear;
}
.app-life__track {
  stroke: var(--app-life-track);
}
.app-life__arc {
  stroke: var(--app-life-ring);
}
.app-life__disc {
  fill: var(--app-life-ring);
}
.app-life__mark line {
  stroke: var(--app-life-mark);
  stroke-width: 3.5px;
  stroke-linecap: round;
}
.app-life__mark circle {
  fill: var(--app-life-mark);
}
@media (prefers-reduced-motion: reduce) {
  .app-life__track,
  .app-life__arc {
    transition: none;
  }
}
</style>
