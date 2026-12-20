<script setup>
import { computed } from "vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotPill from "./MercbotPill.vue";
import { useThinkingWords, useTurns } from "./thinkingMotion.js";

// A chat's working line: the faces of the bots working (or the chat's one bot, in its mood) and what they're doing, read
// out as it changes, and, for the person they work for, Stop beside it, outside what is read out (D-172). While a bot
// thinks it over, before its run names a step, the words roll through other thinking words (D-228); what is read out
// stays "Thinking it over", and the words take the room of the longest, so Stop never moves. Several bots working take
// turns (the owner, 10 Dec): each in turn steps forward from the huddle, its name and its own step (`steps`, by face id)
// shown; what is read out names them all, once. The line is a status named Working, which tells it from the chat's other
// statuses (who's typing, new messages) for a screen reader. A bot another bot asked that isn't in the chat (O22, a face
// with `asked`) is named beside its step even alone, as the timeline names its lines: "Learner, asked by Mercbot".
const props = defineProps({
  status: { type: String, required: true },
  faces: { type: Array, required: true },
  mood: { type: String, default: "working" },
  stoppable: { type: Boolean, default: false },
  // Each working bot's own step, by its face's id: "" or none while it thinks it over.
  steps: { type: Object, default: () => ({}) }
});
const emit = defineEmits(["stop"]);
const turn = useTurns(() => props.faces.length);
const onStage = computed(() => (props.faces.length > 1 ? props.faces[turn.value] : null));
// The bot on stage says its own step; `status` is the newest any of them named, so one that hasn't named its own yet
// thinks it over rather than wear another's.
const line = computed(() => (onStage.value ? props.steps[onStage.value.id] || "Thinking it over" : props.status));
const { rolling, index, words, word } = useThinkingWords(() => line.value);
const together = computed(() => {
  const names = props.faces.map((bot) => bot.name).filter(Boolean);
  return `${[names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ")} are working`;
});

// Stop names what it stops for a screen reader: the bots working, or the chat's one bot.
const stopLabel = computed(() => {
  const names = props.faces.map((bot) => bot.name).filter(Boolean);
  return names.length ? `Stop ${names.join(" and ")}` : "Stop the work";
});
</script>

<template>
  <div class="mb-status">
    <span v-if="onStage" class="mb-status__line" role="status" aria-label="Working">
      <span class="d-sr-only">{{ together }}</span>
      <span class="mb-status__group" aria-hidden="true">
        <span v-for="worker in faces" :key="worker.id" class="mb-status__member" :class="{ 'mb-status__member--on': worker === onStage }">
          <MercbotAvatar :bot="worker" :size="25" :state="worker === onStage ? 'working' : 'thinking'" />
        </span>
      </span>
      <span class="mb-status__turn" aria-hidden="true">
        <Transition name="mb-status-turn" mode="out-in">
          <span :key="onStage.id" class="mb-status__name">{{ onStage.name }}</span>
        </Transition>
        <span v-if="!rolling" class="mb-status__text">{{ line }}<span class="mb-status__glint" :data-words="line" /></span>
        <span v-else class="mb-status__roll">
          <span
            v-for="(thought, at) in words"
            :key="thought"
            class="mb-status__word"
            :class="{ 'mb-status__word--shown': thought === word, 'mb-status__word--gone': at === (index + words.length - 1) % words.length }"
          >{{ thought }}<span class="mb-status__glint" :data-words="thought" /></span>
        </span>
      </span>
    </span>
    <span v-else class="mb-status__line" role="status" aria-label="Working">
      <MercbotAvatar v-if="faces.length" :bot="faces[0]" :size="25" :state="mood" />
      <!-- A bot another asked, not in the chat (O22), is named beside its step: "Learner, asked by Mercbot". -->
      <span v-if="faces[0]?.asked" class="mb-status__name">{{ faces[0].name }}</span>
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

/* The huddle: the bots stand close, the one whose turn it is a step forward, in front and lifted, the others a step back
   and quieter, thinking. Only transforms and opacity move, so nothing around them shifts. */
.mb-status__member {
  display: inline-flex;
  opacity: 0.7;
  transform: scale(0.88);
  transition: opacity 0.3s ease, transform 0.35s cubic-bezier(0.2, 0, 0, 1);
}

.mb-status__member + .mb-status__member {
  margin-left: -6px;
}

.mb-status__member--on {
  position: relative;
  z-index: 1;
  opacity: 1;
  transform: translateY(-2px) scale(1.08);
}

/* Its name, then its step: the name slides in as its turn starts. */
.mb-status__turn {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.mb-status__name {
  flex: none;
  font-size: 14px;
  line-height: 22px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface));
}

.mb-status-turn-enter-active,
.mb-status-turn-leave-active {
  transition: opacity 0.2s ease, transform 0.2s cubic-bezier(0.2, 0, 0, 1);
}

.mb-status-turn-enter-from {
  opacity: 0;
  transform: translateY(40%);
}

.mb-status-turn-leave-to {
  opacity: 0;
  transform: translateY(-40%);
}

@media (prefers-reduced-motion: reduce) {
  .mb-status__member,
  .mb-status-turn-enter-active,
  .mb-status-turn-leave-active {
    transition: none;
  }
}
</style>
