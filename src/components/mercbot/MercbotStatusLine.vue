<script setup>
import { computed } from "vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotPill from "./MercbotPill.vue";
import { useThinkingWords } from "./thinkingMotion.js";

// A chat's working line: the faces of the bots working (or the chat's one bot, in its mood) and what they're doing, read
// out as it changes, and, for the person they work for, Stop beside it, outside what is read out (D-172). While a bot
// thinks it over, before its run names a step, the words roll through other thinking words (D-228); what is read out
// stays "Thinking it over", and the words take the room of the longest, so Stop never moves.
const props = defineProps({
  status: { type: String, required: true },
  faces: { type: Array, required: true },
  mood: { type: String, default: "working" },
  stoppable: { type: Boolean, default: false }
});
const emit = defineEmits(["stop"]);
const { rolling, index, words, word } = useThinkingWords(() => props.status);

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
      <span class="mb-status__text" :class="{ 'd-sr-only': rolling }">{{ status }}<span class="mb-status__glint" :data-words="status" aria-hidden="true" /></span>
      <span v-if="rolling" class="mb-status__roll" aria-hidden="true">
        <span
          v-for="(thought, at) in words"
          :key="thought"
          class="mb-status__word"
          :class="{ 'mb-status__word--shown': thought === word, 'mb-status__word--gone': at === (index + words.length - 1) % words.length }"
        >{{ thought }}<span class="mb-status__glint" :data-words="thought" /></span>
      </span>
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
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-status__text,
.mb-status__word {
  position: relative;
  font-size: 14px;
  line-height: 22px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* The shimmer: a band 0.9 of the words' width, on-surface at its middle and on-surface-variant at its edges, sweeps across
   them from half their width before them to half their width past them every 1.8 s. It is a brighter copy of the words
   seen through a soft window, the window and the copy moved against each other by transform alone, so the words stand
   still and nothing is restyled or repainted while it sweeps (2026-12-06). */
.mb-status__glint {
  position: absolute;
  inset: 0;
  pointer-events: none;
  mask-image: linear-gradient(90deg, transparent 5%, rgb(var(--v-theme-on-surface)) 50%, transparent 95%);
  animation: mb-shimmer 1.8s linear infinite;
  will-change: transform;
}

.mb-status__glint::before {
  content: attr(data-words);
  position: absolute;
  inset: 0;
  color: rgb(var(--v-theme-on-surface));
  white-space: nowrap;
  animation: mb-shimmer-words 1.8s linear infinite;
}

.mb-status__text .mb-status__glint::before {
  overflow: hidden;
  text-overflow: ellipsis;
}

@keyframes mb-shimmer {
  from { transform: translateX(-100%); }
  to { transform: translateX(100%); }
}

@keyframes mb-shimmer-words {
  from { transform: translateX(100%); }
  to { transform: translateX(-100%); }
}

/* The thinking words, each in the same place: the shown one rolls up into view as the one before rolls away. */
.mb-status__roll {
  display: inline-grid;
  overflow: hidden;
}

.mb-status__word {
  grid-area: 1 / 1;
  white-space: nowrap;
  opacity: 0;
  transform: translateY(70%);
  transition: opacity 0.3s ease, transform 0.3s cubic-bezier(0.2, 0, 0, 1);
}

.mb-status__word--gone {
  transform: translateY(-70%);
}

.mb-status__word--shown {
  opacity: 1;
  transform: translateY(0);
}

@media (prefers-reduced-motion: reduce) {
  .mb-status__word {
    transition: none;
  }

  .mb-status__glint {
    display: none;
  }

  .mb-status__text {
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
