<script setup>
import { computed, inject, onBeforeUnmount, ref, watch } from "vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotPeek from "./MercbotPeek.vue";
import MercbotSceneThumb from "./MercbotSceneThumb.vue";
import MercbotTappable from "./MercbotTappable.vue";
import { DOORS_SHOWN, STILL_AFTER_MS, keptOrder } from "./doorRow.js";
import { morphFrom, rememberRect, takeRect } from "./morph.js";
import { NO_WORK_LIGHT, WORK_LIGHT_KEY, ringArc, ringName, ringPeek } from "./workLight.js";

// Doors under Mercbot (amazing mode, P19, plan item 11): in his own chat, under him when he's big and at the band's right
// end when he isn't, the three places the person most likely wants (doorRow.js doorsFor), each a small door drawn as its
// place (MercbotSceneThumb, a den as its bot), named under it with its marks, then All rooms (Go to a room). Each door is
// a door like the rooms' (tappables.js "door", MercbotTappable's one look), and the header acts at its first tap: going
// in is one tap. While the person's thumb or pointer is on the row (or the keyboard in it), its order holds still, until
// 1.5 s after they leave it; then doors that moved travel to their new places (morph.js), never jumping.
//
// A room where a bot works for the person wears a progress ring on its door (plan item 25, design P20; workLight.js):
// a still arc, set by the steps done, a short one while no list says. The ring is its own button: its peek says who
// works and how far, with Go there (the door's own "goto") and Stop (the shell's stop, Classic's), so the door itself
// still goes in at one tap.
const props = defineProps({
  // Every door, best first (doorRow.js doorsFor): the first three show.
  doors: { type: Array, default: () => [] },
  // The header's band: smaller, at its right end.
  band: { type: Boolean, default: false }
});
const emit = defineEmits(["act"]);

// The ids shown when the person's thumb arrived, held until a moment after it left; null while it's away.
const kept = ref(null);
const shown = computed(() => keptOrder(props.doors, kept.value, DOORS_SHOWN));
let stillTimer = null;
/** The person's thumb, pointer or keyboard arrived on the row: the order holds still. */
function touched() {
  clearTimeout(stillTimer);
  stillTimer = null;
  if (!kept.value) kept.value = shown.value.map((door) => door.id);
}
/** They left it: the order may change again 1.5 s after the last touch. */
function released() {
  clearTimeout(stillTimer);
  stillTimer = setTimeout(() => {
    stillTimer = null;
    kept.value = null;
  }, STILL_AFTER_MS);
}
onBeforeUnmount(() => clearTimeout(stillTimer));

// The rings, by door: each `{ arc, name, peek }` where a bot works for the person, else none (useWorkLight.js).
const RING_R = 11;
/** @type {import("./workLight.js").WorkLight} */
const workway = inject(WORK_LIGHT_KEY, NO_WORK_LIGHT);
const rings = computed(() => Object.fromEntries(shown.value.flatMap((door) => {
  const light = workway.of(door.id);
  return light.working && light.mine ? [[door.id, { arc: ringArc(light.fraction, RING_R), name: ringName(light, door.title), peek: ringPeek(light) }]] : [];
})));
// The ring whose peek shows (its door's id), and each ring's button, the peek's anchor.
const peeking = ref("");
const ringButtons = {};
const ringTapped = (id) => { peeking.value = peeking.value === id ? "" : id; };
/** The ring's peek picked Go there or Stop: done by the shell as the door's and a figure's are. */
function ringAct(door, action) {
  peeking.value = "";
  emit("act", { thing: "door", action, place: { chat: { id: door.id }, to: { id: door.id, title: door.name } } });
}
/** Its peek closed without acting: Esc gives the keyboard back to the ring. */
function ringClosed(id, { focus }) {
  peeking.value = "";
  if (focus) ringButtons[id]?.focus();
}

/** A door gone through: up to the shell, which opens its room (the dispatcher's "goto"). */
const went = (picked) => emit("act", picked);
/** All rooms: Go to a room's card. */
const allRooms = () => emit("act", "rooms");

// Doors moving to new places travel there: each noted where it is before the row changes, moved from there after.
const placed = new Map();
const place = (id, element) => {
  if (element) placed.set(id, element);
  else placed.delete(id);
};
// readable-check: allow method-probe - platform object: there is no page outside a browser
const onPage = (element) => typeof Element !== "undefined" && element instanceof Element;
const order = computed(() => shown.value.map((door) => door.id).join(","));
watch(order, () => {
  for (const [id, element] of placed) if (onPage(element)) rememberRect(`door:${id}`, element);
}, { flush: "pre" });
watch(order, () => {
  for (const [id, element] of placed) if (onPage(element)) morphFrom(takeRect(`door:${id}`), element, { kind: "small" });
}, { flush: "post" });
</script>

<template>
  <nav
    class="mb-doors"
    :class="{ 'mb-doors--band': band }"
    aria-label="Your rooms"
    @pointerenter="touched"
    @pointerdown="touched"
    @pointerleave="released"
    @pointercancel="released"
    @focusin="touched"
    @focusout="released"
  >
    <ul class="mb-doors__list">
      <li
        v-for="door in shown"
        :key="door.id"
        :ref="(element) => place(door.id, element)"
        class="mb-doors__door"
        :class="[door.mark && `mb-doors__door--${door.mark}`, { 'mb-doors__door--calling': door.calling }]"
      >
        <MercbotTappable kind="door" :spot="door.id" :place="{ to: { id: door.id, title: door.name } }" class="mb-doors__button" @act="went">
          <span class="mb-doors__frame" :style="door.tint ? { filter: `hue-rotate(${door.tint}deg)` } : undefined">
            <MercbotSceneThumb v-if="door.scene" :title="door.title" :scene="door.scene" />
            <span v-else class="mb-doors__face"><MercbotAvatar v-if="door.bot" :bot="door.bot" :size="44" still /></span>
          </span>
          <v-icon v-if="door.mark === 'card'" class="mb-doors__hand" icon="$adsClick" size="14" aria-hidden="true" />
          <span class="mb-doors__name" aria-hidden="true">{{ door.title }}</span>
        </MercbotTappable>
        <button
          v-if="rings[door.id]"
          :ref="(element) => { ringButtons[door.id] = element; }"
          type="button"
          class="mb-doors__ring"
          :aria-label="rings[door.id].name"
          aria-haspopup="dialog"
          :aria-expanded="peeking === door.id ? 'true' : 'false'"
          @click="ringTapped(door.id)"
        >
          <svg class="mb-doors__ring-mark" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
            <circle class="mb-doors__ring-track" cx="14" cy="14" :r="RING_R" />
            <circle class="mb-doors__ring-arc" cx="14" cy="14" :r="RING_R" :stroke-dasharray="rings[door.id].arc.dash" transform="rotate(-90 14 14)" />
          </svg>
        </button>
        <Teleport v-if="peeking === door.id && rings[door.id]" to="body">
          <MercbotPeek :peek="rings[door.id].peek" :anchor="ringButtons[door.id]" @act="ringAct(door, $event)" @close="ringClosed(door.id, $event)" />
        </Teleport>
      </li>
      <li class="mb-doors__door">
        <button type="button" class="mb-doors__button mb-doors__all" aria-label="All rooms" @click="allRooms">
          <span class="mb-doors__frame mb-doors__frame--all"><v-icon icon="$gridView" size="24" aria-hidden="true" /></span>
          <span class="mb-doors__name" aria-hidden="true">All rooms</span>
        </button>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.mb-doors__list {
  display: flex;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.mb-doors__door {
  position: relative;
  flex: none;
  width: 64px;
}

/* A door: its picture, arched at the top as a door is, at least 56 by 72, its name under it in two lines at most. */
.mb-doors__button {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 64px;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  cursor: pointer;
}

.mb-doors__frame {
  display: grid;
  place-items: center;
  width: 56px;
  height: 72px;
  overflow: hidden;
  border: 2px solid rgb(var(--v-theme-outline-variant));
  border-radius: 28px 28px 6px 6px;
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-doors__frame :deep(.mb-scene-thumb) {
  width: 100%;
  height: 100%;
  aspect-ratio: auto;
  border-radius: 0;
}

.mb-doors__frame--all {
  color: rgb(var(--v-theme-on-surface-variant));
  border-style: dashed;
}

.mb-doors__all:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
  border-radius: 8px;
}

/* Its name, on the page's own surface (never over the picture), so it reads in light and dark. */
.mb-doors__name {
  display: -webkit-box;
  width: 64px;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface));
  font-size: 12px;
  line-height: 16px;
  text-align: center;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

/* Its marks, as the picker's and While you were away's: a dot for unread, "@" for a mention, a hand for a card. */
.mb-doors__door--card::after,
.mb-doors__door--mention::after,
.mb-doors__door--unread::after {
  position: absolute;
  top: -4px;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 12px;
  height: 12px;
  border: 2px solid rgb(var(--v-theme-surface));
  border-radius: 999px;
  background: rgb(var(--v-theme-primary));
  pointer-events: none;
  content: "";
}

.mb-doors__door--card::after {
  min-width: 22px;
  height: 22px;
  background: rgb(var(--v-theme-tertiary));
}

.mb-doors__door--mention::after {
  min-width: 20px;
  height: 20px;
  color: rgb(var(--v-theme-on-primary));
  font-size: 11px;
  font-weight: 700;
  content: "@";
}

.mb-doors__hand {
  position: absolute;
  z-index: 1;
  top: 0;
  right: 4px;
  color: rgb(var(--v-theme-on-tertiary));
}

/* A room calling: its door's frame in the primary colour, still (the call itself rings). */
.mb-doors__door--calling .mb-doors__frame {
  border-color: rgb(var(--v-theme-primary));
}

/* The progress ring: its own button (44 by 44) on the door's lower corner, a still arc on the page's surface. */
.mb-doors__ring {
  position: absolute;
  z-index: 1;
  top: 34px;
  right: -12px;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: none;
  cursor: pointer;
}

.mb-doors__ring:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: -4px;
}

.mb-doors__ring-track {
  fill: rgb(var(--v-theme-surface));
  stroke: rgb(var(--v-theme-outline-variant));
  stroke-width: 4;
}

.mb-doors__ring-arc {
  fill: none;
  stroke: rgb(var(--v-theme-primary));
  stroke-width: 4;
  stroke-linecap: round;
  transition: stroke-dasharray 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

@media (prefers-reduced-motion: reduce) {
  .mb-doors__ring-arc {
    transition: none;
  }
}

/* In the band: no names (each door still says its own), so the row fits beside Mercbot; on a phone, the first door
   and All rooms alone. */
.mb-doors--band .mb-doors__name {
  display: none;
}

.mb-doors--band .mb-doors__door,
.mb-doors--band .mb-doors__button {
  width: 56px;
}

@media (max-width: 599px) {
  .mb-doors--band .mb-doors__door:not(:first-child, :last-child) {
    display: none;
  }
}
</style>
