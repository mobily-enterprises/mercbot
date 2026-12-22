<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref, toRef, watch } from "vue";
import { ON_IDENTITY, ROOM_SCENES, SUN } from "@/theme/palettes.js";
import MercbotVncScreen from "./MercbotVncScreen.vue";
import { STREAM_TRIES, computerApi } from "./computerApi.js";
import { startWords } from "./computerStart.js";
import { pageDocument, useSharedScreen } from "./sharedScreen.js";
import { inFrames, movesPlayed } from "./morph.js";
import { NO_WORK_LIGHT, WORK_LIGHT_KEY, blueprintParts, blueprintWords, partShapes } from "./workLight.js";

// The computer's screen slot (amazing mode, plan item 23; design 3.2, 4.2): a chat's computer shown small, always at the
// same spot, so the eye learns where the computer is: inside the fixed slot every room scene draws its computer around
// (MercbotRoomScene.vue), and in the small monitor beside Mercbot in his own chat (MercbotAmazingHeader.vue). It only
// shows: tapping is the drawn computer's under it (its `screen` thing, tappables.js). The live view of its computer grows
// on the stage from here, and shrinks back here as it's put away (useAmazingStage.js screenSlotOn, by its `data-chat`).
//
// Cheap, as the small live picture beside the chats is (D-185): the computer's state comes from its stream, followed only
// while the tab shows; its picture is the chat's one live picture (sharedScreen.js, plan item 11) at its small, low-rate
// quality (MercbotVncScreen's `small`), view only, and only while the computer is awake, the tab shows and the slot isn't
// `paused` (the room shrunk to its band). While the big view shows that picture, the slot says "On the big screen", and
// it comes back here, still connected, as the big view is put away. Asleep it's the dark screen it's drawn
// with; waking, the same dark glass until the first picture; and a picture that doesn't come within FAILS_AFTER_MS, or a
// stream refused, says "Can't show the screen", with Try again. The one press in it is that Try again: anything else
// falls through to the drawn computer beneath.
//
// It shows the work too (plan item 25, design P20; workLight.js): while a bot works in the chat and the computer sleeps,
// a blueprint whose parts light up as the bot's to-do steps are done (a plain drawing while it works with no list), its
// failing part amber once its turn failed, with Try another way and Leave it; the computer awake, its live picture is
// the work shown. Parts switch by opacity alone, still under reduced motion; only the "busy" drawing's one dot pulses.
//
// It's the computer's switch too (plan item 12): off, it says "Off" on its dark glass, its power light dim; starting, the
// start's phase and step on the little screen, with a step dot (still under reduced motion); on, its live picture and its
// power light lit; a start that failed, "Can't start" with Try again. What the computer is goes up as `power` ("off",
// "starting", "on", "failed", or "" until its state is heard), for the peek of the drawn computer it sits in
// (tappables.js `screen`), whose actions turn it on and off.
const props = defineProps({
  // The chat whose computer it is.
  chatId: { type: String, required: true },
  // Nothing asked for meanwhile: the room in its band.
  paused: { type: Boolean, default: false },
  // The dark glass, as the scene draws its screen.
  glass: { type: String, default: ROOM_SCENES.studio.tvScreen },
  // Its own power light, in its corner; off where the drawing around it has one (the desk computer's).
  light: { type: Boolean, default: true }
});
const emit = defineEmits(["power"]);

/** How long an awake computer's picture may take to come before the slot says it can't show it. */
const FAILS_AFTER_MS = 20000;

// Whether the tab is hidden: nothing is followed or asked for then. Followed only once on the page (never as a server
// renders it).
const mounted = ref(false);
const tabHidden = ref(false);
const page = pageDocument;
const seen = () => { tabHidden.value = Boolean(page()?.hidden); };
// And nothing is asked for while the move that brought it plays (plan item 14): entering a room, its slot is drawn as
// Mercbot's flight in starts, a frame later (MercbotAmazingHeader.vue), and the stream opened then took a long frame out
// of the flight on a slow phone. So the slot looks a frame after it's drawn, once the flight has begun, and follows its
// computer two frames after the moves then playing are over (morph.js movesPlayed), or none played.
const settled = ref(false);
// What cancels the frame it waits for next.
let stopSettling = () => {};
onMounted(() => {
  page()?.addEventListener("visibilitychange", seen);
  seen();
  mounted.value = true;
  // readable-check: allow method-probe - platform object: there are no frames outside a browser
  if (typeof requestAnimationFrame !== "function") {
    settled.value = true;
    return;
  }
  stopSettling = inFrames(1, () => {
    stopSettling = () => {};
    // Two frames after they land (the third frame callback: the first is still the landing frame's, morph.js
    // movesPlayed): the landing frame and the next are theirs and the room's older messages'.
    movesPlayed().then(() => {
      // Gone meanwhile (the person moved on mid-flight): nothing more to look for.
      if (!mounted.value) return;
      stopSettling = inFrames(3, () => {
        settled.value = mounted.value;
      });
    });
  });
});

const following = computed(() => settled.value && Boolean(props.chatId) && !tabHidden.value);
const { state, error, start, heard, link, learned, reconnect, retry, shownIn } = useSharedScreen(toRef(props, "chatId"), { active: following });

// The picture: shown, connected (its first frame drawn), given up on, and how many times it was tried (its key, so Try
// again starts a fresh one).
const connected = ref(false);
const failed = ref(false);
const tries = ref(0);
const live = computed(() => following.value && !props.paused && state.value === "awake" && !failed.value && link.value.status !== "refused");
const picture = computed(() => ({ chatId: props.chatId, small: true }));

// A start that failed: asleep again with its reason, or its start marked failed.
const cantStart = computed(() => state.value === "asleep" && Boolean(error.value || start.value?.failed));
/** What the computer is, for its peek: "off", "starting", "on", "failed", or "" until its state is heard. */
const power = computed(() => {
  if (!heard.value) return "";
  if (cantStart.value) return "failed";
  return { awake: "on", waking: "starting" }[state.value] || "off";
});
watch(power, (now) => emit("power", now), { immediate: true });
// The start's phase and step, in the live view's words (computerStart.js).
const starting = computed(() => startWords({ start: start.value, awake: false, heard: true, link: link.value, elapsedMs: 0, tries: STREAM_TRIES }));

/**
 * What the slot shows: "live", "big" (its picture on the big screen), "waking" (awake, dark until the first picture),
 * "starting" (its start's step), "dark" (off), "cantstart", "paused" or "failed" (its picture didn't come).
 */
const view = computed(() => {
  if (failed.value || link.value.status === "refused") return "failed";
  if (props.paused && state.value === "awake") return "paused";
  if (cantStart.value) return "cantstart";
  if (live.value && shownIn.value === "full") return "big";
  if (state.value === "awake") return connected.value && live.value ? "live" : "waking";
  return state.value === "waking" ? "starting" : "dark";
});

/** Try again on a start that failed: the start taken again by its id (D-280), or a fresh wake with none. */
function startAgain() {
  const id = start.value?.id;
  const asked = id ? computerApi.retry(props.chatId, id) : computerApi.wake(props.chatId);
  // A refusal leaves "Can't start" showing; the big view says why.
  return asked.then(learned, () => {});
}

// A picture that doesn't come in time is given up on; one that comes, or a slot that stops showing it, ends the wait.
let failTimer = null;
watch([live, connected], ([showing, drawn]) => {
  clearTimeout(failTimer);
  failTimer = null;
  if (!showing) connected.value = false;
  else if (!drawn) failTimer = setTimeout(() => { failed.value = true; }, FAILS_AFTER_MS);
}, { immediate: true });
// Another chat's computer starts afresh.
watch(() => props.chatId, () => {
  failed.value = false;
  connected.value = false;
});

/**
 * Try again: a fresh picture (the chat's one, which stops after its own few tries, asked to connect afresh), and the
 * stream opened again when it was refused.
 */
function tryAgain() {
  const refused = link.value.status === "refused";
  failed.value = false;
  connected.value = false;
  tries.value += 1;
  if (refused) reconnect();
  else retry();
}

/** @type {import("./workLight.js").WorkLight} The work in the chat, as the Amazing shell provides it (useWorkLight.js): shown while the computer sleeps. */
const workway = inject(WORK_LIGHT_KEY, NO_WORK_LIGHT);
const light = computed(() => workway.of(props.chatId));
const work = computed(() => (view.value === "dark" ? light.value.show : ""));
const parts = computed(() => (work.value === "blueprint" || work.value === "failed" ? blueprintParts(light.value.steps) : []));

onBeforeUnmount(() => {
  mounted.value = false;
  stopSettling();
  clearTimeout(failTimer);
  page()?.removeEventListener("visibilitychange", seen);
});
</script>

<template>
  <div class="mb-screen-slot" :class="`mb-screen-slot--${view}`" :style="{ '--mb-slot-glass': glass, '--mb-slot-ink': ON_IDENTITY, '--mb-slot-amber': SUN }" :data-chat="chatId" :data-screen="view" :data-work="work || undefined">
    <MercbotVncScreen
      v-if="live"
      :key="tries"
      v-bind="picture"
      class="mb-screen-slot__picture"
      aria-hidden="true"
      @connected="connected = true"
      @disconnected="connected = false"
    />
    <!-- The work: a blueprint lit step by step (amber where it failed), or a plain drawing while a bot works. -->
    <svg v-if="work" class="mb-work" :class="`mb-work--${work}`" viewBox="0 0 140 84" preserveAspectRatio="xMidYMid meet" role="img" :aria-label="blueprintWords(light)">
      <g v-for="part in parts" :key="part.key" class="mb-work__part" :class="`mb-work__part--${part.state}`" :data-step="part.state" :transform="`translate(${part.x} ${part.y})`">
        <component :is="tag" v-for="([tag, attributes], index) in partShapes(part.part, part.w, part.h)" :key="index" v-bind="attributes" />
      </g>
      <g v-if="work === 'busy'" class="mb-work__sheet">
        <rect x="34" y="12" width="72" height="60" rx="3" />
        <path d="M44 28 H96 M44 40 H88 M44 52 H74" />
        <circle class="mb-work__spark" cx="80" cy="52" r="3" />
      </g>
    </svg>
    <div v-if="work === 'failed'" class="mb-screen-slot__chips">
      <button type="button" class="mb-screen-slot__chip mb-screen-slot__chip--again" @click.stop="workway.tryAnotherWay(chatId)">Try another way</button>
      <button type="button" class="mb-screen-slot__chip" @click.stop="workway.leave(chatId)">Leave it</button>
    </div>
    <p v-if="view === 'big'" class="mb-screen-slot__note">On the big screen</p>
    <p v-else-if="view === 'dark' && !work" class="mb-screen-slot__note mb-screen-slot__note--off">Off</p>
    <p v-else-if="view === 'starting'" class="mb-screen-slot__note mb-screen-slot__starting" role="status">
      <span class="mb-screen-slot__dot" aria-hidden="true" />
      <span>{{ starting.title }}</span>
      <span v-if="starting.step" class="mb-screen-slot__step">{{ starting.step }}</span>
    </p>
    <button v-else-if="view === 'cantstart'" type="button" class="mb-screen-slot__again" @click.stop="startAgain">
      <span class="mb-screen-slot__said">Can't start</span>
      <span class="mb-screen-slot__try">Try again</span>
    </button>
    <span v-if="light" class="mb-screen-slot__light" :class="{ 'mb-screen-slot__light--on': power === 'on' }" aria-hidden="true" />
    <button v-if="view === 'failed'" type="button" class="mb-screen-slot__again" @click.stop="tryAgain">
      <span class="mb-screen-slot__said">Can't show the screen</span>
      <span class="mb-screen-slot__try">Try again</span>
    </button>
  </div>
</template>

<style scoped>
/* Over the drawn computer's glass, exactly; only its Try again takes a press. */
.mb-screen-slot {
  position: absolute;
  overflow: hidden;
  border-radius: 2px;
  background: var(--mb-slot-glass);
  pointer-events: none;
  contain: strict;
}

/* Asleep, it's the glass the scene draws, with its glint showing through. */
.mb-screen-slot--dark,
.mb-screen-slot--paused {
  background: transparent;
}

/* The picture fades in over the dark glass as it comes (one opacity transition), and fills the slot. */
.mb-screen-slot__picture {
  position: absolute;
  inset: 0;
  opacity: 0;
  transition: opacity 120ms cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-screen-slot--live .mb-screen-slot__picture {
  opacity: 1;
}

/* The screen's own waiting words and buttons are for the full view: the slot says its own. */
.mb-screen-slot__picture :deep(.mb-vnc__waiting) {
  display: none;
}

.mb-screen-slot__note {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  padding: 4px;
  background: var(--mb-slot-glass);
  color: var(--mb-slot-ink);
  font-size: 11px;
  line-height: 14px;
  text-align: center;
}

/* Off: the word alone on the scene's own glass. */
.mb-screen-slot__note--off {
  background: transparent;
  opacity: 0.7;
}

/* Starting: the phase, its step, and one dot that pulses (still under reduced motion and on a hidden tab). */
.mb-screen-slot__starting {
  flex-direction: column;
  gap: 2px;
}

.mb-screen-slot__step {
  font-size: 10px;
  opacity: 0.75;
}

.mb-screen-slot__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--mb-slot-ink);
  animation: mb-work-spark 1.2s cubic-bezier(0.4, 0, 0.2, 1) infinite alternate;
}

:global(.mb-motion-paused) .mb-screen-slot__dot {
  animation-play-state: paused;
}

/* The power light, in the glass's foot corner: dim while the computer isn't on, lit while it is. */
.mb-screen-slot__light {
  position: absolute;
  right: 3px;
  bottom: 3px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--mb-slot-ink);
  opacity: 0.25;
  transition: opacity 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-screen-slot__light--on {
  opacity: 1;
}

.mb-screen-slot__again {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: center;
  justify-content: center;
  padding: 4px;
  border: 0;
  background: var(--mb-slot-glass);
  color: var(--mb-slot-ink);
  font: inherit;
  font-size: 11px;
  line-height: 14px;
  text-align: center;
  cursor: pointer;
  pointer-events: auto;
}

.mb-screen-slot__try {
  font-weight: 600;
  text-decoration: underline;
}

.mb-screen-slot__again:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

/* The work, drawn in lines of the slot's ink on a blueprint's tint of the theme's primary over the dark glass. */
.mb-work {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  background: rgba(var(--v-theme-primary), 0.3);
  fill: none;
  stroke: var(--mb-slot-ink);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* Each part lit by its step, by opacity alone: done lit, the one under way half lit and dashed, the rest faint. */
.mb-work__part {
  opacity: 0.25;
  transition: opacity 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-work__part--done {
  opacity: 1;
}

.mb-work__part--doing {
  opacity: 0.7;
  stroke-dasharray: 3 2;
}

/* Where it got stuck: amber, lit, and the rest dimmed under the chips. */
.mb-work__part--failed {
  opacity: 1;
  stroke: var(--mb-slot-amber);
  stroke-width: 2.5;
}

.mb-work--failed .mb-work__part:not(.mb-work__part--failed) {
  opacity: 0.2;
}

.mb-work__sheet {
  opacity: 0.8;
}

.mb-work__spark {
  fill: var(--mb-slot-ink);
  animation: mb-work-spark 1.2s cubic-bezier(0.4, 0, 0.2, 1) infinite alternate;
}

@keyframes mb-work-spark {
  from { opacity: 1; }
  to { opacity: 0.3; }
}

:global(.mb-motion-paused) .mb-work__spark {
  animation-play-state: paused;
}

/* Try another way and Leave it: the slot's lower part, its only presses but Try again. */
.mb-screen-slot__chips {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  gap: 2px;
  padding: 2px;
  pointer-events: auto;
}

.mb-screen-slot__chip {
  flex: 1;
  min-height: 32px;
  padding: 2px 4px;
  border: 0;
  border-radius: 6px;
  background: rgb(var(--v-theme-surface-container-highest));
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  font-size: 11px;
  line-height: 13px;
  cursor: pointer;
}

.mb-screen-slot__chip--again {
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
  font-weight: 600;
}

.mb-screen-slot__chip:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 1px;
}

@media (prefers-reduced-motion: reduce) {
  .mb-screen-slot__picture,
  .mb-screen-slot__light,
  .mb-work__part {
    transition: none;
  }

  /* The busy drawing's dot, still. */
  .mb-work__spark {
    animation: none;
  }

  /* The start's step dot, still. */
  .mb-screen-slot__dot {
    animation: none;
  }
}
</style>
