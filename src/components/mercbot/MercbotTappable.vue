<script setup>
import { computed, inject, reactive, ref } from "vue";
import MercbotPeek from "./MercbotPeek.vue";
import { EASE, MOTION } from "./morph.js";
import { TAPPABLE_HOST, peekHost, peekOf, primaryActionOf, tappableName } from "./tappables.js";

// Everything tappable in amazing mode wears this one coded look (the owner, 21 Dec 2026): a real button over the thing's
// drawing (its slot), named from the registry (tappables.js), at least 44 px each way; an outline on hover, a press-in
// as it's pressed (one small transform), a focus ring for the keyboard, and a glint when asked to (a first visit
// showing the person what they can tap). The first tap, or Enter or Space, opens its peek (MercbotPeek.vue); a second
// tap, or the peek's action, acts: it says so upward as `act`, `{ thing, action, place }`, for the shell to do, as the
// menu's tiles are done. Its place's things share one peek (TAPPABLE_HOST, provided by the scene), so one peeks at a time.
const props = defineProps({
  // Which thing it is: a kind of tappables.js's registry.
  kind: { type: String, required: true },
  // Where it is: { chat, title, guideName, to?, member?, app? }, as its name, peek and actions read it.
  place: { type: Object, default: () => ({}) },
  // What the person may do there (chatMenus.js chatRights).
  rights: { type: Object, default: () => ({}) },
  // Which of its kind it is, where a place has several (a figure, a bubble).
  spot: { type: String, default: "" },
  // Glints: shown in turn on a first visit.
  glint: { type: Boolean, default: false }
});
const emit = defineEmits(["act"]);

/** @type {ReturnType<typeof peekHost>} Its place's one peek, or its own where it stands alone. */
const host = inject(TAPPABLE_HOST, () => reactive(peekHost()), true);
const key = computed(() => `${props.kind}:${props.spot}`);
const open = computed(() => host.open === key.value);
const name = computed(() => tappableName(props.kind, props.place));
const peek = computed(() => peekOf(props.kind, props.place, props.rights));
const button = ref(null);

/** A tap (or Enter or Space): its peek the first time, the primary action the next. */
function tap() {
  if (host.tap(key.value) !== "act") return;
  const action = primaryActionOf(props.kind, props.place, props.rights);
  if (action) act(action);
}

/**
 * Does `action` (an id of its peek's actions): its peek closes and the action goes up to whoever runs it. Picked in the
 * peek, the keyboard comes back to the thing first, so a card or the stage it opens gives it back here as it closes
 * (useReturnFocus.js), not to the peek's button, gone by then.
 */
function act(action) {
  if (open.value) {
    button.value?.focus({ preventScroll: true });
    host.close();
  }
  emit("act", { thing: props.kind, action, place: props.place });
}

/** Its peek closing without acting: Esc gives the keyboard back to the thing. */
function closed({ focus }) {
  if (open.value) host.close();
  if (focus) button.value?.focus();
}
</script>

<template>
  <button
    ref="button"
    type="button"
    class="mb-tappable"
    :class="{ 'mb-tappable--glint': glint, 'mb-tappable--open': open }"
    :aria-label="name"
    aria-haspopup="dialog"
    :aria-expanded="open ? 'true' : 'false'"
    :data-thing="kind"
    :style="{ '--mb-press-ms': `${MOTION.fade}ms`, '--mb-tap-ease': EASE }"
    @click="tap"
  >
    <slot />
    <Teleport to="body">
      <MercbotPeek v-if="open" :peek="peek" :anchor="button" @act="act" @close="closed" />
    </Teleport>
  </button>
</template>

<style scoped>
/* A real button that looks like nothing but the thing drawn in it. */
.mb-tappable {
  position: relative;
  display: block;
  min-width: 44px;
  min-height: 44px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: none;
  color: inherit;
  font: inherit;
  line-height: 0;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: transform var(--mb-press-ms) var(--mb-tap-ease);
}

@media (hover: hover) {
  .mb-tappable:hover,
  .mb-tappable--open {
    outline: 2px solid rgba(var(--v-theme-primary), 0.4);
    outline-offset: 2px;
  }
}

.mb-tappable--open {
  outline: 2px solid rgba(var(--v-theme-primary), 0.4);
  outline-offset: 2px;
}

.mb-tappable:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

/* Pressed, it gives a little. */
.mb-tappable:active {
  transform: scale(0.96);
}

/* The glint: a ring pulsing out from it three times, on its own layer. */
.mb-tappable--glint::after {
  position: absolute;
  inset: -4px;
  border: 3px solid rgb(var(--v-theme-primary));
  border-radius: 16px;
  content: "";
  opacity: 0;
  pointer-events: none;
  animation: mb-tappable-glint 0.8s var(--mb-tap-ease) 3;
  will-change: transform, opacity;
}

@keyframes mb-tappable-glint {
  0% { opacity: 0; transform: scale(0.9); }
  40% { opacity: 1; }
  100% { opacity: 0; transform: scale(1.15); }
}

:global(.mb-motion-paused) .mb-tappable--glint::after {
  animation-play-state: paused;
}

@media (prefers-reduced-motion: reduce) {
  .mb-tappable {
    transition: none;
  }

  /* A still ring in place of the pulses. */
  .mb-tappable--glint::after {
    opacity: 1;
    animation: none;
    will-change: auto;
  }
}
</style>
