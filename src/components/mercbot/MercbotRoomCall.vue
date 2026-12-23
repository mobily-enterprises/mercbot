<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotSceneThumb from "./MercbotSceneThumb.vue";
import { SWIPE_DOWN_PX } from "./layerStack.js";
import { EASE, MOTION } from "./morph.js";

// Calls from other rooms (amazing mode, P18, plan item 17; useRoomCalls.js keeps them, roomCalls.js has the rules): in a
// layer over everything (stages, card trays, the live view), never in the header's flow, so nothing under them moves.
// Each is the calling room's picture, its caller leaning out of the door, their first line, Go there and ×; it slides
// in from the right and, ringing, wiggles three times, then waits still. While the person is busy (typing, talking,
// driving the computer) each is a small pill instead, that never rings. They come in just under the header (`under`),
// never over what it holds (the way back, a room's things and sign, the menu), and above the composer, over the header's
// foot only where the screen has no room between them. On a phone a call is a strip across the width, and a swipe up
// puts it away as × does. Under reduced motion it fades in and doesn't wiggle. The glow a landing gives
// a message (landing.js) is drawn here too, the calls' own.
const props = defineProps({
  // The calls shown, newest first: { chatId, title, line, scene, bot, caller, ringing } (useRoomCalls.js `shown`).
  calls: { type: Array, default: () => [] },
  // How many more call than show: a "+n" on the last.
  more: { type: Number, default: 0 },
  // The person is busy: pills, never ringing.
  quiet: { type: Boolean, default: false },
  // The header the calls come in under: its foot is their top.
  under: { type: Object, default: null }
});
const emit = defineEmits(["go", "dismiss"]);

// Where they stand: the header's foot (--mb-calls-top) and their own height (--mb-calls-height), read as the browser lays
// them out; the style keeps them on the screen and above the composer (--mb-composer-clearance) with them.
const layer = ref(null);
const placed = ref({ top: 0, height: 0 });
function place() {
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  const header = typeof Element !== "undefined" && props.under instanceof Element ? props.under : null;
  placed.value = { top: Math.round(header?.getBoundingClientRect().bottom ?? 0), height: Math.ceil(layer.value?.offsetHeight ?? 0) };
}
let sizes = null;
watch(() => props.under, (header, before) => {
  if (before) sizes?.unobserve(before);
  if (header) sizes?.observe(header);
  place();
}, { flush: "post" });
watch(() => [props.calls.length, props.quiet], place, { flush: "post" });
onMounted(() => {
  // readable-check: allow method-probe - platform object: there are no observers outside a browser
  if (typeof ResizeObserver !== "undefined") {
    sizes = new ResizeObserver(place);
    if (layer.value) sizes.observe(layer.value);
    if (props.under) sizes.observe(props.under);
  }
  window.addEventListener("resize", place, { passive: true });
  place();
});
onBeforeUnmount(() => {
  sizes?.disconnect();
  window.removeEventListener("resize", place);
});

const boxOf = (event) => event.currentTarget.closest(".mb-room-call");
/** Go there, from the call's box, which the room grows from. */
const go = (call, event) => emit("go", call.chatId, boxOf(event));

// A swipe up on a call (a phone's strip) puts it away.
let swipeFrom = null;
const swipeStart = (event) => { swipeFrom = event.changedTouches[0].clientY; };
function swipeEnd(call, event) {
  const from = swipeFrom;
  swipeFrom = null;
  if (from !== null && from - event.changedTouches[0].clientY >= SWIPE_DOWN_PX) emit("dismiss", call.chatId);
}
</script>

<template>
  <section
    ref="layer"
    class="mb-room-calls"
    :style="{ '--mb-call-ms': `${MOTION.placeShort}ms`, '--mb-call-ease': EASE, '--mb-calls-top': `${placed.top}px`, '--mb-calls-height': `${placed.height}px` }"
    aria-label="Calls from other rooms"
  >
    <article
      v-for="(call, index) in calls"
      :key="call.chatId"
      class="mb-room-call"
      :class="{ 'mb-room-call--pill': quiet, 'mb-room-call--ringing': call.ringing && !quiet }"
      :data-call="call.chatId"
      @touchstart.passive="swipeStart"
      @touchend="swipeEnd(call, $event)"
    >
      <button v-if="quiet" type="button" class="mb-room-call__pill" :aria-label="`Go to ${call.title}: ${call.line}`" @click="go(call, $event)">
        <span class="mb-room-call__room mb-room-call__room--small">
          <MercbotSceneThumb v-if="call.scene" :title="call.title" :scene="call.scene" />
          <MercbotAvatar v-else-if="call.bot" :bot="call.bot" :size="24" still />
        </span>
        <span class="mb-room-call__pill-name" aria-hidden="true">{{ call.title }}</span>
      </button>
      <template v-else>
        <!-- The room, its caller leaning out of the door. -->
        <span class="mb-room-call__room" aria-hidden="true">
          <MercbotSceneThumb v-if="call.scene" :title="call.title" :scene="call.scene" />
          <span v-else class="mb-room-call__den"><MercbotAvatar v-if="call.bot" :bot="call.bot" :size="40" still /></span>
          <span v-if="call.caller" class="mb-room-call__caller">
            <MercbotAvatar v-if="call.caller.bot" :bot="call.caller.bot" :size="28" still />
            <span v-else class="mb-room-call__initials">{{ call.caller.initials }}</span>
          </span>
        </span>
        <div class="mb-room-call__words">
          <p class="mb-room-call__line">{{ call.line }}</p>
          <div class="mb-room-call__actions">
            <button type="button" class="mb-room-call__go" @click="go(call, $event)">Go there</button>
            <button type="button" class="mb-room-call__close" :aria-label="`Not now: ${call.title}`" @click="emit('dismiss', call.chatId)">
              <v-icon icon="$close" size="18" aria-hidden="true" />
            </button>
          </div>
        </div>
      </template>
      <span v-if="more && index === calls.length - 1" class="mb-room-call__more" :aria-label="`${more} more`">+{{ more }}</span>
    </article>
  </section>
</template>

<style scoped>
/* Over everything, at the right just under the header, above the composer, inside the screen's safe area; on a phone,
   strips across the width. */
.mb-room-calls {
  --mb-calls-gap: 12px;

  position: fixed;
  top: max(
    calc(var(--mb-calls-gap) + env(safe-area-inset-top)),
    min(
      calc(var(--mb-calls-top, 0px) + var(--mb-calls-gap)),
      calc(100dvh - var(--mb-composer-clearance, 0px) - var(--mb-calls-height, 0px) - var(--mb-calls-gap))
    )
  );
  right: calc(12px + env(safe-area-inset-right));
  z-index: 2450;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  width: min(360px, calc(100vw - 24px));
  pointer-events: none;
}

.mb-room-call {
  position: relative;
  display: flex;
  gap: 12px;
  width: 100%;
  padding: 8px;
  border-radius: 16px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: var(--mb-shadow-popover);
  pointer-events: auto;
  animation: mb-room-call-in var(--mb-call-ms) var(--mb-call-ease);
}

/* The room's picture, the caller leaning out of its door at its right edge. */
.mb-room-call__room {
  position: relative;
  flex: none;
  width: 88px;
  height: 56px;
  transform-origin: 50% 100%;
}

.mb-room-call__room :deep(.mb-scene-thumb) {
  width: 100%;
  height: 100%;
  aspect-ratio: auto;
  border-radius: 10px;
}

.mb-room-call__den {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  border-radius: 10px;
  background: rgb(var(--v-theme-surface-container-highest));
}

.mb-room-call__caller {
  position: absolute;
  right: -8px;
  bottom: -4px;
  transform: rotate(-12deg);
  transform-origin: 0 100%;
}

.mb-room-call__initials {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 2px solid rgb(var(--v-theme-surface-container-high));
  border-radius: 50%;
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
  font-size: 11px;
  font-weight: 600;
}

.mb-room-call--ringing .mb-room-call__room {
  will-change: transform;
  animation: mb-room-call-ring 300ms ease-in-out 3;
}

.mb-room-call__words {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.mb-room-call__line {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  font-size: 14px;
  line-height: 20px;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.mb-room-call__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.mb-room-call__go,
.mb-room-call__close {
  min-width: 44px;
  min-height: 44px;
  border: 0;
  border-radius: 22px;
  cursor: pointer;
}

.mb-room-call__go {
  padding: 0 16px;
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
  font-size: 14px;
  font-weight: 400;
}

.mb-room-call__close {
  display: grid;
  place-items: center;
  background: none;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-room-call__go:focus-visible,
.mb-room-call__close:focus-visible,
.mb-room-call__pill:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

/* Busy: a 32 px pill, the room's picture and its name, a tap away. Its hit area is 44 px all the same. */
.mb-room-call--pill {
  width: auto;
  padding: 0;
  border-radius: 16px;
}

.mb-room-call__pill {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px 0 4px;
  border: 0;
  border-radius: 16px;
  background: none;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}

.mb-room-call__pill::before {
  position: absolute;
  inset: -6px 0;
  content: "";
}

.mb-room-call__room--small {
  width: 40px;
  height: 24px;
}

.mb-room-call__pill-name {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-room-call__more {
  position: absolute;
  top: -6px;
  left: -6px;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  border-radius: 12px;
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
  font-size: 12px;
  font-weight: 600;
  line-height: 24px;
  text-align: center;
}

@keyframes mb-room-call-in {
  from { transform: translateX(110%); }
  to { transform: translateX(0); }
}

@keyframes mb-room-call-ring {
  0%, 100% { transform: rotate(0); }
  25% { transform: rotate(-4deg); }
  75% { transform: rotate(4deg); }
}

@keyframes mb-room-call-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}

@media (max-width: 599px) {
  .mb-room-calls {
    --mb-calls-gap: 8px;

    right: 8px;
    left: 8px;
    width: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mb-room-call {
    animation: mb-room-call-fade 120ms linear;
  }

  .mb-room-call--ringing .mb-room-call__room {
    animation: none;
  }
}
</style>

<style>
/* A message or card landed on (landing.js): one glow around it, 600 ms, its own layer's opacity alone; where motion is
   reduced, a still outline for the same moment. */
.mb-landed,
.mb-landed--still {
  position: relative;
}

.mb-landed::after,
.mb-landed--still::after {
  position: absolute;
  inset: -4px;
  border-radius: 16px;
  box-shadow: 0 0 0 3px rgb(var(--v-theme-primary));
  pointer-events: none;
  content: "";
}

.mb-landed::after {
  opacity: 0;
  animation: mb-landed-glow 600ms cubic-bezier(0.4, 0, 0.2, 1) 1;
}

.mb-landed:focus,
.mb-landed--still:focus {
  outline: none;
}

@media (prefers-reduced-motion: reduce) {
  .mb-landed::after {
    opacity: 1;
    animation: none;
  }
}

@keyframes mb-landed-glow {
  0% { opacity: 0; }
  40% { opacity: 1; }
  100% { opacity: 0; }
}
</style>
