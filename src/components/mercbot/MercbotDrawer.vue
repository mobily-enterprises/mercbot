<script setup>
// On a phone the chat list is a drawer over the chat (useShellLayout): it slides in from the left over a dimmed
// backdrop, and closes with a tap on the backdrop or a swipe back toward the edge, following the finger as it goes. A
// swipe toward the right over the chat opens it (D-207), unless it starts on something that scrolls sideways; the
// computer's screen keeps its touches to itself (screenTouch.js).
// Only its transform and the backdrop's opacity move, so it stays cheap on any phone; with reduced motion it just
// appears and goes. Elsewhere the list stays in its place: the same element holds it, laid out as if it weren't there
// (display: contents), so a window crossing the phone's width keeps the list mounted, and with it whatever it has open
// (New home, from the home menu, and what was typed in it).
import { onBeforeUnmount, onMounted, ref } from "vue";
import { SWIPE_START_PX, scrollsSideways, swipeCloses, swipeOpens } from "./drawerSwipe.js";

const props = defineProps({
  phone: { type: Boolean, required: true }
});
const open = defineModel("open", { type: Boolean, required: true });
const panel = ref(null);
// How far the finger has pulled the drawer toward its edge, in pixels (0 or less).
const dragged = ref(0);
const dragging = ref(false);
// The touch under way, if any: where and when it started.
let touch = null;

// Touch events, not pointer events: the browser cancels a pointer the moment the list under the finger would scroll,
// while a touch's moves keep arriving.
function start(event) {
  if (!props.phone) return;
  const [finger] = event.changedTouches;
  if (event.touches.length !== 1 || !finger) return;
  touch = { id: finger.identifier, x: finger.clientX, y: finger.clientY, at: event.timeStamp };
}

/** The touch under way's own finger, among those `event` changed. */
const fingerOf = (event) => [...event.changedTouches].find((finger) => finger.identifier === touch?.id);

function move(event) {
  const finger = fingerOf(event);
  if (!finger) return;
  const dx = finger.clientX - touch.x;
  const dy = finger.clientY - touch.y;
  if (!dragging.value) {
    if (Math.hypot(dx, dy) < SWIPE_START_PX) return;
    // Up or down scrolls the list, and a move away from the edge isn't a close: the touch is left to the page.
    if (dx >= 0 || Math.abs(dy) > Math.abs(dx)) {
      touch = null;
      return;
    }
    dragging.value = true;
  }
  dragged.value = Math.min(0, dx);
}

// A swipe over the rest of the shell while the drawer is closed: where and when it started.
let opening = null;
let host = null;

function openStart(event) {
  opening = null;
  const [finger] = event.touches;
  if (!props.phone || open.value || event.touches.length !== 1 || scrollsSideways(event.target, host)) return;
  opening = { x: finger.clientX, y: finger.clientY, at: event.timeStamp };
}

function openEnd(event) {
  const [finger] = event.changedTouches;
  if (!opening || !finger) return;
  const dx = finger.clientX - opening.x;
  const sideways = Math.abs(dx) > Math.abs(finger.clientY - opening.y);
  if (sideways && swipeOpens({ dragged: dx, width: window.innerWidth, ms: event.timeStamp - opening.at })) open.value = true;
  opening = null;
}

onMounted(() => {
  host = panel.value?.parentElement || null;
  host?.addEventListener("touchstart", openStart, { passive: true });
  host?.addEventListener("touchend", openEnd, { passive: true });
});
onBeforeUnmount(() => {
  host?.removeEventListener("touchstart", openStart);
  host?.removeEventListener("touchend", openEnd);
});

function release(event, { cancelled = false } = {}) {
  if (!fingerOf(event)) return;
  const closes = !cancelled && dragging.value && swipeCloses({ dragged: dragged.value, width: panel.value?.offsetWidth || 0, ms: event.timeStamp - touch.at });
  touch = null;
  dragging.value = false;
  // A swipe that closes slides the drawer out from where the finger left it (afterLeave puts it back); anything else
  // springs it back.
  if (closes) open.value = false;
  else dragged.value = 0;
}
</script>

<template>
  <Transition name="mb-drawer-scrim">
    <div v-if="phone && open" class="mb-drawer__scrim" @click="open = false" />
  </Transition>
  <Transition name="mb-drawer" :css="phone" @after-leave="dragged = 0">
    <div
      v-show="!phone || open"
      ref="panel"
      :class="phone ? ['mb-drawer', { 'mb-drawer--dragging': dragging }] : 'mb-drawer-host'"
      :style="phone ? { '--mb-drawer-dragged': `${dragged}px` } : undefined"
      @touchstart.passive="start"
      @touchmove.passive="move"
      @touchend="release"
      @touchcancel="release($event, { cancelled: true })"
    >
      <slot />
    </div>
  </Transition>
</template>

<style scoped>
.mb-drawer-host {
  display: contents;
}

.mb-drawer {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 21;
  box-shadow: var(--mb-shadow-popover);
  transform: translateX(var(--mb-drawer-dragged, 0px));
  /* As the app's other drawers (Vuetify's v-navigation-drawer) slide, in and out. */
  transition: transform 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-drawer--dragging {
  transition: none;
}

.mb-drawer-enter-from,
.mb-drawer-leave-to {
  transform: translateX(-100%);
}

.mb-drawer__scrim {
  position: absolute;
  inset: 0;
  z-index: 20;
  background: rgba(var(--v-theme-scrim), 0.18);
}

.mb-drawer-scrim-enter-active,
.mb-drawer-scrim-leave-active {
  transition: opacity 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-drawer-scrim-enter-from,
.mb-drawer-scrim-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .mb-drawer,
  .mb-drawer-scrim-enter-active,
  .mb-drawer-scrim-leave-active {
    transition: none;
  }
}
</style>
