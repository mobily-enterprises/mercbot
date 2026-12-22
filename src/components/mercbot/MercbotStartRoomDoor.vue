<script setup>
import MercbotTappable from "./MercbotTappable.vue";

// The door row with no rooms yet (amazing mode, plan item 13, J1's "Could get lost"): one door, Start a room, under
// Mercbot where the doors to the person's rooms will stand, so the row is never empty. A door like the others (tappables.js
// "door", MercbotTappable's one look): its tap opens New room (the dispatcher's "room"), whose room then arrives in the
// row (arrivals.js).
const emit = defineEmits(["act"]);
// Named as a door to a room still to be made: "Door to a new room".
const place = Object.freeze({ to: { id: "", title: "a new room" } });
const start = () => emit("act", "room");
</script>

<template>
  <nav class="mb-start-door" aria-label="Your rooms">
    <MercbotTappable kind="door" spot="start-room" :place="place" class="mb-start-door__button" @act="start">
      <span class="mb-start-door__frame"><v-icon icon="$add" size="28" aria-hidden="true" /></span>
      <span class="mb-start-door__name" aria-hidden="true">Start a room</span>
    </MercbotTappable>
  </nav>
</template>

<style scoped>
.mb-start-door__button {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 64px;
  min-height: 44px;
}

/* A door's shape, arched at the top, dashed: a place still to be made. */
.mb-start-door__frame {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 72px;
  border: 2px dashed rgb(var(--v-theme-outline));
  border-radius: 28px 28px 6px 6px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-start-door__name {
  font-size: 12px;
  line-height: 16px;
  text-align: center;
}
</style>
