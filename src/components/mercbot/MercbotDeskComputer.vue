<script setup>
import { useId } from "vue";

// The little desktop computer beside Mercbot in his own chat (plan item 23; MercbotAmazingHeader.vue draws it, with its
// tappable over it and the screen slot on its glass): a monitor with a bezel a little thicker at its foot, a neck, a
// stand and a keyboard in front, drawn in the scene's colours. Asleep, its glass is the dark glass with a soft sheen
// rather than a flat block; its power light is on while the computer is awake or working and dim while it sleeps, as
// its parent says by `--mb-desk-power` (1 or a dim fraction), fading as it changes (at once under reduced motion).
// The glass is at 6, 5 and 90 by 54 in its 102 by 88 drawing (5:3, as a room's slot is), where its parent lays the slot.
defineProps({
  // The scene's colours for it: { frame, glass, glint }.
  colours: { type: Object, required: true }
});
const sheen = `mb-desk-sheen-${useId()}`;
</script>

<template>
  <svg class="mb-desk" viewBox="0 0 102 88" aria-hidden="true" :style="{ '--mb-desk-frame': colours.frame, '--mb-desk-glass': colours.glass, '--mb-desk-glint': colours.glint }">
    <defs>
      <linearGradient :id="sheen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" class="mb-desk__sheen-top" />
        <stop offset="1" class="mb-desk__sheen-foot" />
      </linearGradient>
    </defs>
    <path class="mb-desk__body" d="M45 67 H57 L59 77 H43 Z" />
    <rect class="mb-desk__body" x="29" y="76" width="44" height="4" rx="2" />
    <rect class="mb-desk__body" x="0.5" y="0.5" width="101" height="67" rx="6" />
    <rect class="mb-desk__glass" x="6" y="5" width="90" height="54" rx="2" />
    <rect x="6" y="5" width="90" height="54" rx="2" :fill="`url(#${sheen})`" />
    <path class="mb-desk__reflection" d="M62 5 H76 L52 59 H38 Z" />
    <circle class="mb-desk__light" cx="51" cy="63.5" r="1.8" />
    <rect class="mb-desk__body" x="15" y="80.5" width="72" height="7" rx="2" />
    <path class="mb-desk__keys" d="M19 82.6 H83 M19 85.2 H83" />
  </svg>
</template>

<style scoped>
.mb-desk {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}

/* The case, the neck, the stand and the keyboard: the scene's frame colour, edged in the theme's outline so it reads on a
   dark page too. */
.mb-desk__body {
  fill: var(--mb-desk-frame);
  stroke: rgb(var(--v-theme-outline-variant));
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}

.mb-desk__glass {
  fill: var(--mb-desk-glass);
}

/* Dark glass with a soft sheen from its top corner and one faint reflection across it. */
.mb-desk__sheen-top {
  stop-color: var(--mb-desk-glint);
  stop-opacity: 0.22;
}

.mb-desk__sheen-foot {
  stop-color: var(--mb-desk-glass);
  stop-opacity: 0;
}

.mb-desk__reflection {
  fill: var(--mb-desk-glint);
  opacity: 0.08;
}

.mb-desk__keys {
  fill: none;
  stroke: var(--mb-desk-glint);
  stroke-dasharray: 3 1.4;
  stroke-width: 1.4;
  opacity: 0.35;
}

.mb-desk__light {
  fill: var(--mb-desk-glint);
  opacity: var(--mb-desk-power, 1);
  transition: opacity 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

@media (prefers-reduced-motion: reduce) {
  .mb-desk__light {
    transition: none;
  }
}
</style>
