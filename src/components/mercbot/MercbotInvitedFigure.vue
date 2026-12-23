<script setup>
// Someone invited into a room who hasn't joined yet (J10, plan item 40; roomInvitations.js), as they stand in its picture
// (MercbotRoomScene.vue): their figure greyed and faded, still, with an envelope at its shoulder, and their name tag as
// everyone's, readable. Nothing to tap: they aren't in the room yet. Once they join they step in as everyone does.
defineProps({
  // { name, initials, email }, roomInvitations.js invitedFigures.
  member: { type: Object, required: true }
});
</script>

<template>
  <span class="mb-invited" role="img" :aria-label="`${member.email}, invited, not joined yet`">
    <span class="mb-invited__face" aria-hidden="true">{{ member.initials }}</span>
    <svg class="mb-invited__envelope" width="22" height="16" viewBox="0 0 22 16" aria-hidden="true">
      <rect x="1" y="1" width="20" height="14" rx="2" />
      <path d="m1.5 2 9.5 7 9.5-7" />
    </svg>
    <span class="mb-invited__tag" aria-hidden="true">{{ member.name }}</span>
  </span>
</template>

<style scoped>
.mb-invited {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

/* The figure as a person's in the room (.mb-scene__person), greyed, faded and dashed. */
.mb-invited__face {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border: 3px dashed rgb(var(--v-theme-outline));
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-highest));
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 18px;
  font-weight: 600;
  line-height: 1;
  opacity: 0.6;
}

.mb-invited__envelope {
  position: absolute;
  top: 34px;
  right: -8px;
  fill: rgb(var(--v-theme-surface));
  stroke: rgb(var(--v-theme-on-surface-variant));
  stroke-width: 1.5;
  stroke-linejoin: round;
}

.mb-invited__tag {
  padding: 1px 10px;
  border-radius: 999px;
  background: rgba(var(--v-theme-surface), 0.9);
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
}

/* A phone's figures stand smaller (roomScenes.js CAST_SPOTS). */
@media (max-width: 599px) {
  .mb-invited__face {
    width: 48px;
    height: 48px;
    font-size: 16px;
  }

  .mb-invited__envelope {
    top: 28px;
  }

  .mb-invited__tag {
    max-width: 56px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}
</style>
