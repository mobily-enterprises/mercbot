<script setup>
import { ROOM_SCENES } from "@/theme/palettes.js";

// Who can come into a new room, as two drawn doors (amazing mode, plan item 13, C-CHAT-01; Classic's New room keeps its
// two radios): a glass door for an open room, anyone in the home walking in, and a wooden door with a lock for a private
// one, only who's invited. One is always chosen (open first, as a room is by default), and they are a radio group: a tap
// picks one, the arrow keys move between them, and only the chosen one is in the tab order. The doors are drawn in the
// rooms' own colours (ROOM_SCENES: the studio's glass door, the quiet corner's wooden one); a chosen door stands open a
// little and lifts, the other stays shut.
const props = defineProps({
  // "public" or "private".
  kind: { type: String, default: "public" },
  homeName: { type: String, default: "this home" }
});
const emit = defineEmits(["pick"]);

const glass = ROOM_SCENES.studio;
const wood = ROOM_SCENES.quiet;
const DOORS = Object.freeze(["public", "private"]);
const chosen = (kind) => (props.kind === "private" ? "private" : "public") === kind;
const choose = (kind) => emit("pick", kind);
/** The arrow keys move the choice to the other door, as a radio group's do. */
function keyed(event, kind) {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const other = DOORS[(DOORS.indexOf(kind) + 1) % DOORS.length];
  choose(other);
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  if (typeof document !== "undefined") document.getElementById(`mb-room-door-${other}`)?.focus();
}
</script>

<template>
  <div class="mb-room-doors" role="radiogroup" aria-label="Who can come in">
    <button
      id="mb-room-door-public"
      type="button"
      role="radio"
      class="mb-room-doors__door"
      :class="{ 'mb-room-doors__door--chosen': chosen('public') }"
      :aria-checked="chosen('public') ? 'true' : 'false'"
      :aria-label="`Open room: anyone in ${homeName} can come in`"
      :tabindex="chosen('public') ? 0 : -1"
      @click="choose('public')"
      @keydown="keyed($event, 'public')"
    >
      <svg class="mb-room-doors__picture" width="72" height="96" viewBox="0 0 72 96" aria-hidden="true">
        <rect x="6" y="4" width="60" height="90" rx="4" :fill="glass.doorFrame" />
        <g class="mb-room-doors__leaf">
          <rect x="12" y="10" width="48" height="84" rx="2" :fill="glass.door" />
          <rect class="mb-room-doors__glass" x="18" y="16" width="36" height="54" rx="2" :fill="glass.glass" />
          <path d="M24 22 34 22 26 40 22 40Z" :fill="glass.frame" opacity="0.7" />
          <circle cx="52" cy="58" r="3" :fill="glass.knob" />
        </g>
      </svg>
      <span class="mb-room-doors__words">
        <span class="mb-room-doors__name">Open</span>
        <span class="mb-room-doors__line">Anyone in {{ homeName }} can come in</span>
      </span>
    </button>
    <button
      id="mb-room-door-private"
      type="button"
      role="radio"
      class="mb-room-doors__door"
      :class="{ 'mb-room-doors__door--chosen': chosen('private') }"
      :aria-checked="chosen('private') ? 'true' : 'false'"
      aria-label="Private room: only who you invite"
      :tabindex="chosen('private') ? 0 : -1"
      @click="choose('private')"
      @keydown="keyed($event, 'private')"
    >
      <svg class="mb-room-doors__picture" width="72" height="96" viewBox="0 0 72 96" aria-hidden="true">
        <rect x="6" y="4" width="60" height="90" rx="4" :fill="wood.doorFrame" />
        <g class="mb-room-doors__leaf">
          <rect x="12" y="10" width="48" height="84" rx="2" :fill="wood.door" />
          <rect x="18" y="18" width="36" height="26" rx="2" :fill="wood.cabinetLine" />
          <rect x="18" y="52" width="36" height="34" rx="2" :fill="wood.cabinetLine" />
          <g class="mb-room-doors__lock">
            <path d="M44 50v-4a6 6 0 0 1 12 0v4" fill="none" :stroke="wood.knob" stroke-width="3" />
            <rect x="41" y="50" width="18" height="14" rx="3" :fill="wood.knob" />
            <circle cx="50" cy="56" r="2" :fill="wood.door" />
          </g>
        </g>
      </svg>
      <span class="mb-room-doors__words">
        <span class="mb-room-doors__name">Private</span>
        <span class="mb-room-doors__line">Only who you invite</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.mb-room-doors {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.mb-room-doors__door {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  min-height: 88px;
  padding: 12px 8px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 16px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  text-align: center;
  cursor: pointer;
}

.mb-room-doors__door:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-room-doors__door--chosen {
  border-color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}

/* The chosen door stands a little open and lifts: one small move (transform only). */
.mb-room-doors__picture {
  transition: transform 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-room-doors__leaf {
  transform-origin: 12px 52px;
  transition: transform 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-room-doors__door--chosen .mb-room-doors__picture {
  transform: translateY(-2px);
}

.mb-room-doors__door--chosen .mb-room-doors__leaf {
  transform: scaleX(0.86);
}

.mb-room-doors__words {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mb-room-doors__name {
  font-size: 14px;
  font-weight: 600;
}

.mb-room-doors__line {
  font-size: 13px;
  line-height: 18px;
}

@media (prefers-reduced-motion: reduce) {
  .mb-room-doors__picture,
  .mb-room-doors__leaf {
    transition: none;
  }
}
</style>
