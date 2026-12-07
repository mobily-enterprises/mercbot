<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import MercbotTourCard from "./MercbotTourCard.vue";
import { placeCard } from "./appsTourSteps.js";
import { findAnchor } from "./tourAnchors.js";

// The apps tour on the screen (D-278): a spotlight on the real control the card points at (the page dimmed around it),
// and the card beside it, or at the foot of a phone. Nothing here takes a click: the dimming lets every click through,
// so the person uses the control itself, and the card isn't modal. It follows the control as the page moves (an app
// opening, the sidebar sliding in, the window resized), brings it into view once per card, and gives the card the focus
// at each card (`focusTick`). Escape and Enter go to the tour (`key`), except in a menu or dialog of the page's own.
const props = defineProps({
  card: { type: Object, required: true },
  counter: { type: String, default: "" },
  announcement: { type: String, default: "" },
  phone: { type: Boolean, default: false },
  focusTick: { type: Number, required: true }
});
const emit = defineEmits(["act", "key"]);

const FOLLOW_MS = 250;
const PAD = 4;
const cardPart = ref(null);
const target = ref(null);
const size = ref({ width: 320, height: 180 });
const viewport = ref({ width: 0, height: 0 });
let shown = null;

function follow() {
  const found = findAnchor(props.card.anchors || []);
  target.value = found ? { top: found.top - PAD, left: found.left - PAD, right: found.right + PAD, bottom: found.bottom + PAD } : null;
  viewport.value = { width: window.innerWidth, height: window.innerHeight };
  const element = cardPart.value?.element;
  if (element) size.value = { width: element.offsetWidth, height: element.offsetHeight };
  // A control scrolled out of view is brought into it, once a card, so the person can still scroll away.
  if (found && shown !== props.card) {
    shown = props.card;
    const outside = found.top < 0 || found.bottom > viewport.value.height;
    // At once, not smoothly: nothing glides, so reduced motion is kept too.
    if (outside && !found.frame) found.element.scrollIntoView({ block: "center" });
  }
}

const spot = computed(() => (target.value
  ? {
    transform: `translate(${target.value.left}px, ${target.value.top}px)`,
    width: `${target.value.right - target.value.left}px`,
    height: `${target.value.bottom - target.value.top}px`
  }
  : null));
const place = computed(() => placeCard({ target: target.value, card: size.value, viewport: viewport.value, phone: props.phone }));

watch(() => props.focusTick, () => nextTick(() => {
  follow();
  cardPart.value?.focus();
}));

/** Escape and Enter for the tour, unless a menu or dialog of the page's own has them. */
function onKey(event) {
  if (event.defaultPrevented || (event.target instanceof Element && event.target.closest(".v-overlay__content"))) return;
  emit("key", event, cardPart.value?.element || null);
}

let timer = null;
onMounted(() => {
  follow();
  cardPart.value?.focus();
  // readable-check: allow released-timers - shared resource: the spotlight following its control, released as the tour's overlay goes
  timer = setInterval(follow, FOLLOW_MS);
  window.addEventListener("resize", follow);
  window.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  window.removeEventListener("resize", follow);
  window.removeEventListener("keydown", onKey);
});
</script>

<template>
  <div class="mb-tour" data-tour-overlay>
    <div v-if="spot" class="mb-tour__spot" :style="spot" aria-hidden="true" />
    <div v-else class="mb-tour__dim" aria-hidden="true" />
    <MercbotTourCard
      ref="cardPart"
      :card="card"
      :counter="counter"
      :announcement="announcement"
      :place="place"
      :phone="phone"
      @act="emit('act', $event)"
    />
  </div>
</template>

<style scoped>
/* Above the shell's own parts (the drawer, the open app), below the page's menus and dialogs. Nothing in it takes a
   pointer but the card. */
.mb-tour__spot,
.mb-tour__dim {
  position: fixed;
  z-index: 1000;
  pointer-events: none;
}

.mb-tour__dim {
  inset: 0;
  background: rgba(var(--v-theme-scrim), 0.18);
}

.mb-tour__spot {
  border-radius: 12px;
  outline: 2px solid rgb(var(--v-theme-primary));
  box-shadow: 0 0 0 100vmax rgba(var(--v-theme-scrim), 0.18);
  top: 0;
  left: 0;
  /* It moves to the next control in 200ms (transform only); its size changes at once. */
  transition: transform 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

@media (prefers-reduced-motion: reduce) {
  .mb-tour__spot {
    transition: none;
  }
}
</style>
