<script setup>
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { computed, onBeforeUnmount, onMounted, ref, toRef, watch } from "vue";
import { STREAM_TRIES } from "./computerApi.js";
import { problemReport, reportProblem, startWords, useStartClock } from "./computerStart.js";
import { useSharedScreen } from "./sharedScreen.js";
import { attachScreenTouch } from "./screenTouch.js";
import MercbotPill from "./MercbotPill.vue";

// A chat's computer's whole desktop over VNC (D-13, D-197), scaled to fit. View-only unless `control` is on; in
// control, the person's mouse and keys go through it. Every view of a chat's computer shows its one live picture
// (sharedScreen.js, plan item 11): this frame holds it while it's the view showing it, and says where it is while
// another view has it; taking control is the one change that opens it again, with a new ticket (D16).
const props = defineProps({
  // The chat whose computer it is.
  chatId: { type: String, required: true },
  control: { type: Boolean, default: false },
  // Why the computer didn't start, when its last wake failed: shown with Retry, which asks for another (`retry`).
  problem: { type: String, default: "" },
  // The small live picture (D-185): a lower quality, and no screen while the tab is hidden.
  small: { type: Boolean, default: false },
  // In a chat's line (the working screen, the Your turn card): it gives the picture up to a full view.
  inline: { type: Boolean, default: false }
});
const emit = defineEmits(["connected", "disconnected", "retry", "reconnect", "zoom"]);

const target = ref(null);
const viewport = ref(null);
const shared = useSharedScreen(toRef(props, "chatId"), { frame: target, small: toRef(props, "small"), inline: toRef(props, "inline"), control: toRef(props, "control") });
const { state, start, heard, link, connected, failed, refusal, here, shownIn } = shared;
const awake = computed(() => state.value === "awake");
// Where the picture is while another view holds it (sharedScreen.js shownIn).
const ELSEWHERE = Object.freeze({ small: "In the small view", inline: "In the chat", full: "On the big screen" });

// While the screen isn't showing (D-280): what the start is doing, from its server, the time since it began, cold or
// late, and its one moving part, which stops while the tab is hidden.
const { elapsedMs, hidden } = useStartClock(start);
const words = computed(() => startWords({
  start: start.value,
  awake: awake.value,
  heard: heard.value,
  link: link.value,
  elapsedMs: elapsedMs.value,
  tries: STREAM_TRIES
}));
const paths = usePaths();
function report() {
  const help = `${paths.page("/troubleshooting", { surface: "help" })}#the-computer-is-taking-a-long-time-to-start`;
  reportProblem(problemReport({ chatId: String(props.chatId), title: words.value.title, elapsed: words.value.elapsed, error: props.problem }), help);
}

// The view's zoom (D-201): 1 fits the whole desktop; pinching grows the box noVNC fits it into, which the viewport
// scrolls (screenTouch.js).
const zoom = ref(1);
function show(next, left, top) {
  const box = target.value;
  const frame = viewport.value;
  if (!box || !frame) return;
  zoom.value = Math.min(4, Math.max(1, next));
  box.style.width = `${zoom.value * 100}%`;
  box.style.height = `${zoom.value * 100}%`;
  frame.scrollLeft = Math.max(0, left);
  frame.scrollTop = Math.max(0, top);
  emit("zoom", zoom.value);
}
const fit = () => show(1, 0, 0);
let detachTouch = null;

// The picture showing or not, as the view using it needs to know (Take over, Paste, recording wait for it).
watch(connected, (showing) => emit(showing ? "connected" : "disconnected"));
onMounted(() => {
  if (connected.value) emit("connected");
  if (viewport.value) {
    detachTouch = attachScreenTouch(viewport.value, {
      canvas: () => target.value?.querySelector("canvas"),
      control: () => props.control,
      view: () => ({ zoom: zoom.value, left: viewport.value.scrollLeft, top: viewport.value.scrollTop }),
      show
    });
  }
});
onBeforeUnmount(() => detachTouch?.());

defineExpose({ focus: shared.focus, fit, type: shared.type });
</script>

<template>
  <v-theme-provider theme="dark" with-background class="mb-vnc">
    <div ref="viewport" class="mb-vnc__viewport">
      <div ref="target" class="mb-vnc__target" />
    </div>
    <div v-if="failed" class="mb-vnc__waiting mb-vnc__waiting--failed" role="alert">
      <p>{{ refusal || "Couldn't reach the screen." }}</p>
      <MercbotPill tone="dark" @click.stop="shared.retry()">Try again</MercbotPill>
    </div>
    <div v-else-if="problem && !awake" class="mb-vnc__waiting mb-vnc__waiting--failed" role="alert">
      <p>The computer didn't start. {{ problem }}</p>
      <div class="mb-vnc__actions">
        <MercbotPill tone="dark" @click.stop="emit('retry')">Retry</MercbotPill>
        <v-btn variant="text" size="small" @click.stop="report">Report a problem</v-btn>
      </div>
    </div>
    <div v-else-if="!connected && !heard && link.status === 'refused'" class="mb-vnc__waiting mb-vnc__waiting--failed" role="alert">
      <p>Couldn't connect to this chat's computer.</p>
      <MercbotPill tone="dark" @click.stop="emit('reconnect')">Retry</MercbotPill>
    </div>
    <div v-else-if="connected && !here" class="mb-vnc__waiting" role="status">
      <p class="mb-vnc__title">{{ ELSEWHERE[shownIn] }}</p>
    </div>
    <div v-else-if="!connected" class="mb-vnc__waiting" :class="{ 'mb-vnc__waiting--late': words.overrun }" role="status">
      <div
        class="mb-vnc__progress"
        :class="{ 'mb-vnc__progress--paused': hidden }"
        role="progressbar"
        :aria-label="words.title"
      >
        <span class="mb-vnc__progress-bar" />
      </div>
      <p class="mb-vnc__title">{{ words.title }}</p>
      <p v-if="words.step || words.elapsed" class="mb-vnc__meta">
        {{ [words.step, words.elapsed].filter(Boolean).join(" · ") }}
      </p>
      <p v-if="words.note" class="mb-vnc__note">{{ words.note }}</p>
      <div v-if="words.overrun" class="mb-vnc__actions">
        <MercbotPill tone="dark" @click.stop="emit('retry')">Retry</MercbotPill>
        <v-btn variant="text" size="small" @click.stop="report">Report a problem</v-btn>
      </div>
    </div>
  </v-theme-provider>
</template>

<style scoped>
.mb-vnc {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
}

/* The fingers are the view's (screenTouch.js): the browser neither scrolls nor zooms the page under them. */
.mb-vnc__viewport {
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: none;
}

.mb-vnc__target,
.mb-vnc__target :deep(.mb-shared-screen) {
  width: 100%;
  height: 100%;
}

.mb-vnc__waiting {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
  pointer-events: none;
}

.mb-vnc__waiting--failed {
  pointer-events: auto;
}

.mb-vnc__waiting p {
  margin: 0;
}

.mb-vnc__title {
  font-size: 14px;
  color: rgb(var(--v-theme-on-surface));
}

.mb-vnc__meta {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.mb-vnc__note {
  max-width: 340px;
  padding: 0 16px;
  text-align: center;
}

.mb-vnc__waiting--late,
.mb-vnc__actions {
  pointer-events: auto;
}

.mb-vnc__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: center;
}

/* The start's one moving part (D-280): Material 3's indeterminate linear indicator, its bar moved by transform alone,
   so the compositor draws it; stopped while the tab is hidden, and still with reduced motion. It exists only while the
   screen isn't showing. */
.mb-vnc__progress {
  position: relative;
  width: 200px;
  height: 4px;
  overflow: hidden;
  border-radius: 2px;
  background: rgb(var(--v-theme-surface-container-highest));
}

.mb-vnc__progress-bar {
  position: absolute;
  inset: 0 auto 0 0;
  width: 40%;
  border-radius: 2px;
  background: rgb(var(--v-theme-primary));
  animation: mb-vnc-progress 1.8s cubic-bezier(0.2, 0, 0, 1) infinite;
}

.mb-vnc__progress--paused .mb-vnc__progress-bar {
  animation-play-state: paused;
}

@keyframes mb-vnc-progress {
  from { transform: translateX(-100%); }
  to { transform: translateX(250%); }
}

@media (prefers-reduced-motion: reduce) {
  .mb-vnc__progress-bar {
    animation: none;
    transform: translateX(75%);
  }
}
</style>
