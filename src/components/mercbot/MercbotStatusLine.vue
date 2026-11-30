<script setup>
import { computed } from "vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotPill from "./MercbotPill.vue";

// A chat's working line: the faces of the bots working (or the chat's one bot, in its mood) and what they're doing, read
// out as it changes, and, for the person they work for, Stop beside it, outside what is read out (D-172).
const props = defineProps({
  status: { type: String, required: true },
  faces: { type: Array, required: true },
  mood: { type: String, default: "working" },
  stoppable: { type: Boolean, default: false }
});
const emit = defineEmits(["stop"]);

// Stop names what it stops for a screen reader: the bots working, or the chat's one bot.
const stopLabel = computed(() => {
  const names = props.faces.map((bot) => bot.name).filter(Boolean);
  return names.length ? `Stop ${names.join(" and ")}` : "Stop the work";
});
</script>

<template>
  <div class="mb-status">
    <span class="mb-status__line" role="status">
      <span v-if="faces.length > 1" class="mb-status__group">
        <span v-for="worker in faces" :key="worker.id" class="mb-status__member">
          <MercbotAvatar :bot="worker" :size="25" state="working" />
        </span>
      </span>
      <MercbotAvatar v-else-if="faces.length" :bot="faces[0]" :size="25" :state="mood" />
      <span class="mb-status__text">{{ status }}</span>
    </span>
    <MercbotPill v-if="stoppable" class="mb-status__stop" :aria-label="stopLabel" @click="emit('stop')">Stop</MercbotPill>
  </div>
</template>

<style scoped>
/* As high as the Stop pill (30px), so the line doesn't move when Stop shows or goes. */
.mb-status {
  display: flex;
  align-items: center;
  gap: 13px;
  min-height: 30px;
}

.mb-status__line {
  display: flex;
  align-items: center;
  gap: 13px;
  min-width: 0;
}

/* Stop (D-172) sits at the line's end, never squeezed by a long step. */
.mb-status__stop {
  flex: none;
}

.mb-status__text {
  font-size: 14px;
  line-height: 22px;
  background: linear-gradient(
    90deg,
    rgb(var(--v-theme-on-surface-variant)) 0%,
    rgb(var(--v-theme-on-surface-variant)) 35%,
    rgb(var(--v-theme-on-surface)) 50%,
    rgb(var(--v-theme-on-surface-variant)) 65%,
    rgb(var(--v-theme-on-surface-variant)) 100%
  );
  background-size: 300% 100%;
  background-clip: text;
  color: transparent;
  animation: mb-shimmer 1.8s linear infinite;
}

@keyframes mb-shimmer {
  from { background-position: 100% 0; }
  to { background-position: 0 0; }
}

@media (prefers-reduced-motion: reduce) {
  .mb-status__text {
    animation: none;
    background: none;
    color: rgb(var(--v-theme-on-surface));
  }
}

.mb-status__group {
  display: inline-flex;
  flex: none;
}

.mb-status__member {
  display: inline-flex;
}

.mb-status__member + .mb-status__member {
  margin-left: -8px;
}
</style>
