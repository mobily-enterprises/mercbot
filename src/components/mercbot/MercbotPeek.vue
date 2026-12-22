<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { EASE, MOTION } from "./morph.js";
import { useLayer } from "./layerStack.js";
import { peekPlacement, scrollMovesThing } from "./tappables.js";

// A peek (design P6): a small speech bubble from the thing tapped, naming it, saying one line about it and offering its
// actions, the primary one first (tappables.js). It hangs under the thing, its tail pointing at it (above it where
// there's no room below), and on a phone it docks to the bottom edge, in reach of the thumb. It opens from its tail
// (opacity and scale, one small move), takes the keyboard to its first action, and closes on Esc (the keyboard going
// back to the thing), a tap anywhere else, or the page scrolling away under it. A tap on the thing itself is the
// thing's: its second tap acts.
const props = defineProps({
  // { title, line, actions: [{ id, label, primary }] }, as tappables.js peekOf gives it.
  peek: { type: Object, required: true },
  // The thing's button, which it hangs from.
  anchor: { type: /** @type {import("vue").PropType<HTMLElement>} */ (Object), required: true }
});
const emit = defineEmits(["act", "close"]);
// The topmost of the shell's layers while it shows (layerStack.js): Back closes it first.
useLayer("peek", () => true, () => emit("close", { focus: false }));

const bubble = ref(null);
// Where it is, until it's measured: out of sight, so it never shows in the wrong place.
const place = ref({ left: -9999, top: 0, below: true, tail: 24 });

function onKey(event) {
  if (event.key === "Escape") {
    event.stopPropagation();
    emit("close", { focus: true });
  }
}
function onPointer(event) {
  if (bubble.value?.contains(event.target) || props.anchor.contains(event.target)) return;
  emit("close", { focus: false });
}
// The page scrolling the thing away under it closes it; another box scrolling (the chat under a room) doesn't.
const onScroll = (event) => {
  if (event.type === "resize" || scrollMovesThing(event.target, props.anchor)) emit("close", { focus: false });
};

onMounted(async () => {
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  if (typeof document === "undefined" || !bubble.value) return;
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  place.value = peekPlacement(props.anchor.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight },
    { width: bubble.value.offsetWidth, height: bubble.value.offsetHeight });
  await nextTick();
  bubble.value?.querySelector("button")?.focus();
});
onBeforeUnmount(() => {
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  if (typeof document === "undefined") return;
  document.removeEventListener("keydown", onKey, true);
  document.removeEventListener("pointerdown", onPointer, true);
  window.removeEventListener("scroll", onScroll, { capture: true });
  window.removeEventListener("resize", onScroll);
});
</script>

<template>
  <div
    ref="bubble"
    class="mb-peek"
    :class="place.below ? 'mb-peek--below' : 'mb-peek--above'"
    role="dialog"
    :aria-label="peek.title"
    :style="{ '--mb-peek-left': `${place.left}px`, '--mb-peek-top': `${place.top}px`, '--mb-peek-tail': `${place.tail}px`, '--mb-peek-ms': `${MOTION.small}ms`, '--mb-peek-ease': EASE, '--mb-peek-fade': `${MOTION.fade}ms` }"
  >
    <strong class="mb-peek__title">{{ peek.title }}</strong>
    <p class="mb-peek__line">{{ peek.line }}</p>
    <div v-if="peek.actions.length" class="mb-peek__actions">
      <button
        v-for="action in peek.actions"
        :key="action.id"
        type="button"
        class="mb-peek__action"
        :class="{ 'mb-peek__action--primary': action.primary }"
        @click="emit('act', action.id)"
      >
        {{ action.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
/* On the page's top layer, above the header and the chat, as any of the frame's layers. */
.mb-peek {
  position: fixed;
  z-index: 2400;
  top: var(--mb-peek-top);
  left: var(--mb-peek-left);
  width: max-content;
  min-width: 180px;
  max-width: min(320px, calc(100vw - 16px));
  padding: 12px 14px;
  border-radius: 20px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: var(--mb-shadow-popover);
  transform-origin: var(--mb-peek-tail) 0;
  animation: mb-peek-in var(--mb-peek-ms) var(--mb-peek-ease) both;
}

.mb-peek--above {
  transform-origin: var(--mb-peek-tail) 100%;
}

/* Its tail, pointing at the thing. */
.mb-peek::before {
  position: absolute;
  left: calc(var(--mb-peek-tail) - 8px);
  width: 16px;
  height: 16px;
  background: inherit;
  content: "";
  transform: rotate(45deg);
}

.mb-peek--below::before {
  top: -7px;
}

.mb-peek--above::before {
  bottom: -7px;
}

.mb-peek__title {
  display: block;
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}

.mb-peek__line {
  margin: 2px 0 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 14px;
  line-height: 20px;
}

.mb-peek__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

/* Each one a tap target of 44 px at least (plan ground rules). */
.mb-peek__action {
  min-width: 48px;
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid rgb(var(--v-theme-outline));
  border-radius: 22px;
  background: none;
  color: rgb(var(--v-theme-primary));
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.mb-peek__action--primary {
  border-color: transparent;
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
}

.mb-peek__action:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

@keyframes mb-peek-in {
  from { opacity: 0; transform: scale(0.85); }
  to { opacity: 1; transform: scale(1); }
}

/* On a phone it docks to the bottom edge, in reach of the thumb, its tail hidden. */
@media (max-width: 599px) {
  .mb-peek {
    top: auto;
    right: 8px;
    bottom: calc(8px + env(safe-area-inset-bottom));
    left: 8px;
    width: auto;
    max-width: none;
    transform-origin: 50% 100%;
  }

  .mb-peek::before {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mb-peek {
    animation-name: mb-peek-fade;
    animation-duration: var(--mb-peek-fade);
  }
}

@keyframes mb-peek-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
</style>
