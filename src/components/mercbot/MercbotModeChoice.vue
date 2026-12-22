<script setup>
import { BRAND_ORANGE } from "@/theme/palettes.js";
import { SPECIAL_SHAPE } from "./avatarShapes.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import { shellPreferences } from "./shellPreferences.js";

// The setup's first question (amazing mode, docs/amazing-mode-design.md, D-322): how this person wants to use Mercbot,
// "Amazing!" (one character, Mercbot, who takes them where the work is) or "Classic" (everything in view, as today). Two
// big buttons, side by side on a computer and one above the other on a phone, each with its picture drawn in code (no
// images, D-322) and a line on what it is. The choice is kept on this device (shellPreferences `mode`), and `chosen`
// says which, so the setup goes on.
const emit = defineEmits(["chosen"]);

const MODES = Object.freeze([
  {
    value: "amazing",
    title: "Amazing!",
    text: "Just talk to Mercbot. It takes you wherever the work is, and stays with you there."
  },
  {
    value: "classic",
    title: "Classic",
    text: "Everything in view: rooms, bots, apps and settings in a sidebar, for people who like to see it all."
  }
]);
// Mercbot's own face for the Amazing! picture: its own cloud in its orange, the logo (D-44).
const MERCBOT = Object.freeze({ id: "mode-choice", name: "Mercbot", color: BRAND_ORANGE, shape: SPECIAL_SHAPE.id });

function choose(mode) {
  shellPreferences.mode = mode;
  emit("chosen", mode);
}
</script>

<template>
  <div class="mb-modes" role="group" aria-label="How do you want to use Mercbot?">
    <button
      v-for="mode in MODES"
      :key="mode.value"
      type="button"
      class="mb-modes__choice"
      :class="`mb-modes__choice--${mode.value}`"
      :aria-pressed="String(shellPreferences.mode === mode.value)"
      :data-mode="mode.value"
      @click="choose(mode.value)"
    >
      <span class="mb-modes__picture" aria-hidden="true">
        <template v-if="mode.value === 'amazing'">
          <svg class="mb-modes__scene" viewBox="0 0 240 150" preserveAspectRatio="xMidYMid slice">
            <circle cx="120" cy="80" r="62" class="mb-modes__glow" />
            <circle cx="120" cy="80" r="40" class="mb-modes__glow mb-modes__glow--inner" />
            <rect x="22" y="46" width="34" height="62" rx="6" class="mb-modes__door" />
            <circle cx="49" cy="80" r="2.5" class="mb-modes__knob" />
            <rect x="184" y="46" width="34" height="62" rx="6" class="mb-modes__door" />
            <circle cx="191" cy="80" r="2.5" class="mb-modes__knob" />
            <path d="M84 30 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3z" class="mb-modes__spark" />
            <path d="M160 22 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" class="mb-modes__spark" />
            <path d="M170 118 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5z" class="mb-modes__spark" />
            <rect x="136" y="108" width="52" height="22" rx="11" class="mb-modes__bubble" />
            <rect x="146" y="117" width="32" height="4" rx="2" class="mb-modes__line" />
          </svg>
          <MercbotAvatar class="mb-modes__face" :bot="MERCBOT" :size="76" state="happy" still />
        </template>
        <svg v-else class="mb-modes__scene" viewBox="0 0 240 150" preserveAspectRatio="xMidYMid slice">
          <rect x="34" y="20" width="172" height="112" rx="10" class="mb-modes__window" />
          <rect x="34" y="20" width="52" height="112" rx="10" class="mb-modes__side" />
          <rect x="76" y="20" width="10" height="112" class="mb-modes__side" />
          <rect x="44" y="34" width="32" height="6" rx="3" class="mb-modes__line" />
          <rect x="44" y="50" width="26" height="5" rx="2.5" class="mb-modes__line mb-modes__line--soft" />
          <rect x="44" y="62" width="30" height="5" rx="2.5" class="mb-modes__line mb-modes__line--soft" />
          <rect x="44" y="74" width="22" height="5" rx="2.5" class="mb-modes__line mb-modes__line--soft" />
          <rect x="44" y="92" width="28" height="5" rx="2.5" class="mb-modes__line mb-modes__line--soft" />
          <rect x="44" y="104" width="24" height="5" rx="2.5" class="mb-modes__line mb-modes__line--soft" />
          <rect x="98" y="36" width="64" height="16" rx="8" class="mb-modes__bubble" />
          <rect x="128" y="60" width="66" height="16" rx="8" class="mb-modes__bubble mb-modes__bubble--mine" />
          <rect x="98" y="84" width="54" height="16" rx="8" class="mb-modes__bubble" />
          <rect x="98" y="112" width="96" height="12" rx="6" class="mb-modes__composer" />
        </svg>
      </span>
      <span class="mb-modes__words">
        <span class="mb-modes__title">{{ mode.title }}</span>
        <span class="mb-modes__text">{{ mode.text }}</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.mb-modes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.mb-modes__choice {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 320px;
  padding: 0;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 24px;
  background: rgb(var(--v-theme-surface-container-low));
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 150ms, box-shadow 150ms;
}

.mb-modes__choice:hover {
  border-color: rgb(var(--v-theme-outline));
  box-shadow: 0 2px 8px rgba(var(--v-theme-shadow), 0.12);
}

.mb-modes__choice:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.mb-modes__choice[aria-pressed="true"] {
  border: 2px solid rgb(var(--v-theme-primary));
}

.mb-modes__picture {
  position: relative;
  display: grid;
  flex: 1;
  place-items: center;
  min-height: 180px;
}

.mb-modes__choice--amazing .mb-modes__picture {
  background: rgb(var(--v-theme-tertiary-container));
}

.mb-modes__choice--classic .mb-modes__picture {
  background: rgb(var(--v-theme-secondary-container));
}

.mb-modes__scene {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.mb-modes__face {
  position: relative;
}

.mb-modes__glow {
  fill: rgb(var(--v-theme-surface));
  opacity: 0.35;
}

.mb-modes__glow--inner {
  opacity: 0.55;
}

.mb-modes__door {
  fill: rgb(var(--v-theme-surface));
  opacity: 0.75;
}

.mb-modes__knob {
  fill: rgb(var(--v-theme-on-tertiary-container));
}

.mb-modes__spark {
  fill: rgb(var(--v-theme-tertiary));
}

.mb-modes__window {
  fill: rgb(var(--v-theme-surface));
}

.mb-modes__side {
  fill: rgb(var(--v-theme-surface-container-high));
}

.mb-modes__line {
  fill: rgb(var(--v-theme-on-surface-variant));
}

.mb-modes__line--soft {
  opacity: 0.45;
}

.mb-modes__bubble {
  fill: rgb(var(--v-theme-surface-container-highest));
}

.mb-modes__bubble--mine {
  fill: rgb(var(--v-theme-primary));
}

.mb-modes__composer {
  fill: none;
  stroke: rgb(var(--v-theme-outline-variant));
  stroke-width: 1.5;
}

.mb-modes__words {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px 20px 20px;
}

.mb-modes__title {
  font-size: 22px;
  font-weight: 600;
  line-height: 28px;
}

.mb-modes__text {
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* On a phone the two fill the screen one above the other. */
@media (max-width: 599px) {
  .mb-modes {
    grid-template-columns: 1fr;
    gap: 12px;
  }

  .mb-modes__choice {
    min-height: calc((100dvh - 220px) / 2);
  }

  .mb-modes__picture {
    min-height: 120px;
  }

  .mb-modes__words {
    padding: 12px 16px 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mb-modes__choice {
    transition: none;
  }
}
</style>
