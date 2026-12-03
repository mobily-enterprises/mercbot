<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotVncScreen from "./MercbotVncScreen.vue";
import { enterLandscapeFullScreen, isPhone, leaveLandscapeFullScreen, pageMediaQuery } from "@/browser.js";
import { refusedWork, saidByServer } from "./accountApi.js";
import { chatsApi } from "./chatsApi.js";
import { afterStateChange, computerApi, useComputerStream } from "./computerApi.js";

// Live view of a chat's computer, its whole desktop (D-13, D14, D16, D-197): the computer belongs to the chat, and
// anyone who can open the chat can watch it, take it over and hand it back. Taking over and handing back are the
// shell's (they post the chat's lines); `inControl` says whether this person has it now.
const props = defineProps({
  // The bot the view speaks of: the one being taught, else the chat's leader, which uses the computer; null with none.
  bot: { type: Object, default: null },
  chatId: { type: String, required: true },
  // Who runs this computer, what it is and who may use it (chatView.js leaderLine and computerLine).
  whose: { type: String, default: "" },
  inControl: { type: Boolean, default: false },
  // An archived chat's computer (D-101) can only be watched: the server refuses taking it over.
  archived: { type: Boolean, default: false },
  handover: { type: Boolean, default: false },
  teach: { type: Boolean, default: false },
  // Shrunk to a small live picture beside the chats (D-185): the same view, so the screen stays connected.
  minimised: { type: Boolean, default: false }
});
const emit = defineEmits(["close", "done", "taught", "take-over", "hand-back", "failure", "minimise", "restore"]);

const active = ref(true);
const root = ref(null);
const screen = ref(null);

// On a phone (D-201) the computer takes the whole screen, sideways: its desktop is wide. Where the browser allows it
// (Android), the view goes full screen and turns itself; elsewhere a card asks to turn the phone. A finger is the mouse
// in control, two fingers move the view and pinch it in and out (screenTouch.js); Fit brings it back whole.
const phone = ref(false);
const upright = ref(false);
const zoom = ref(1);
let uprightQuery = null;
const readUpright = () => {
  upright.value = Boolean(uprightQuery?.matches);
};
function enterFullScreen() {
  if (phone.value && !props.minimised) enterLandscapeFullScreen(root.value.$el);
}
const leaveFullScreen = leaveLandscapeFullScreen;
watch(() => props.minimised, (minimised) => (minimised ? leaveFullScreen() : enterFullScreen()));
const { state, error } = useComputerStream(computed(() => props.chatId), active);

// Why this view's wake failed: the computer went from waking back to asleep with its reason, or the wake itself was
// refused. The screen shows it with Try again instead of "Starting the desktop…", and nothing wakes it again by itself.
const problem = ref("");
function wake() {
  problem.value = "";
  computerApi.wake(props.chatId).catch((failure) => {
    // A wake the copy refused is counted (accountApi.js refusedWork).
    if (!refusedWork(failure)) problem.value = saidByServer(failure, "Try again in a moment.");
  });
}

// If the computer stops while the view is open (it slept, or its server went), wake it again; one that didn't start
// says why instead.
watch(state, (current, previous) => {
  const next = afterStateChange(previous, current, error.value, Boolean(problem.value));
  if (next === "failed") problem.value = error.value;
  else if (next === "wake") wake();
});
const connected = ref(false);

// Teach a task: a banner offers Start recording; while recording, a
// counting timer chip stops it and a red outline marks the screen. × removes the banner, and
// during a recording it throws the recording away. Recording stops by itself after 10 minutes.
const MAX_SECONDS = 600;
const teachState = ref(props.teach ? "ready" : "off");
// Teaching a bot on the computer already open shows the banner on the same view.
watch(() => props.teach, (teach) => {
  if (teach && teachState.value === "off") teachState.value = "ready";
});
const elapsed = ref(0);
let startedAt = 0;
let ticker = null;

async function startRecording() {
  if (teachState.value === "starting") return;
  teachState.value = "starting";
  try {
    await chatsApi.teachStart(props.chatId, props.bot.id);
  } catch (error) {
    teachState.value = "ready";
    emit("failure", error);
    return;
  }
  // The view closed while the server was starting it: nothing would ever stop it, so it's thrown away now.
  if (!active.value) {
    chatsApi.teachStop(props.chatId, props.bot.id, true).catch(() => {});
    return;
  }
  teachState.value = "recording";
  startedAt = Date.now();
  elapsed.value = 0;
  ticker = setInterval(() => {
    elapsed.value = Math.floor((Date.now() - startedAt) / 1000);
    if (elapsed.value >= MAX_SECONDS) stopRecording();
  }, 250);
}

function stopRecording() {
  clearInterval(ticker);
  teachState.value = "off";
  emit("taught");
}

function dismissTeach() {
  if (teachState.value === "recording") {
    clearInterval(ticker);
    chatsApi.teachStop(props.chatId, props.bot.id, true).catch(() => {});
  }
  teachState.value = "off";
}

const timer = computed(() => `${Math.floor(elapsed.value / 60)}:${String(elapsed.value % 60).padStart(2, "0")}`);

// Escape is the one key we keep: it hands control back (or closes when only watching).
function onKey(event) {
  // Minimised, the keys are the chats' again.
  if (event.key !== "Escape" || props.minimised) return;
  event.preventDefault();
  event.stopPropagation();
  // While the screen isn't showing, there's nothing to hand back: Escape closes the view.
  if (props.inControl && !props.handover && !props.teach && connected.value) emit("hand-back");
  else emit("close");
}

onMounted(() => {
  wake();
  window.addEventListener("keydown", onKey, true);
  phone.value = isPhone();
  if (phone.value) {
    uprightQuery = pageMediaQuery("(orientation: portrait)");
    readUpright();
    uprightQuery.addEventListener("change", readUpright);
    enterFullScreen();
  }
});

onBeforeUnmount(() => {
  if (teachState.value === "recording") dismissTeach();
  active.value = false;
  window.removeEventListener("keydown", onKey, true);
  if (uprightQuery) uprightQuery.removeEventListener("change", readUpright);
  if (phone.value) leaveFullScreen();
});
</script>

<template>
  <v-theme-provider
    theme="dark"
    with-background
    ref="root"
    class="mb-live"
    :class="{ 'mb-live--mini': minimised, 'mb-live--phone': phone && !minimised }"
    :role="minimised ? 'region' : 'dialog'"
    aria-label="This chat's computer"
  >
    <!-- Minimised: a small card with the live screen, what the person is doing with it, Restore and Close. -->
    <div v-if="minimised" class="mb-live__mini-bar">
      <span class="mb-live__mini-text">
        <span class="mb-live__name">This chat's computer</span>
        <span class="mb-live__whose">{{ inControl ? "You have control" : "Watching" }}</span>
      </span>
      <button type="button" class="mb-live__icon" aria-label="Restore the live view" title="Restore" @click="emit('restore')">
        <v-icon icon="$openInFull" size="18" />
      </button>
      <button type="button" class="mb-live__icon" aria-label="Close the live view" title="Close" @click="emit('close')">
        <v-icon icon="$close" size="18" />
      </button>
    </div>
    <template v-else>
      <p class="mb-live__title">
        <span class="mb-live__name">This chat's computer</span>
        <span v-if="whose" class="mb-live__whose">{{ whose }}</span>
      </p>
      <button type="button" class="mb-live__icon mb-live__minimise" aria-label="Minimise the live view" title="Minimise: keep chatting" @click="emit('minimise')">
        <v-icon icon="$minimize" size="18" />
      </button>
      <button type="button" class="mb-live__icon mb-live__collapse" aria-label="Close the live view" title="Close" @click="emit('close')">
        <v-icon icon="$collapseContent" size="18" />
      </button>
    </template>

    <div v-if="bot && teachState !== 'off'" v-show="!minimised" class="mb-teach" role="region" aria-label="Teach a task">
      <span class="mb-teach__text">
        {{ teachState === "recording"
          ? `Recording. Go through the whole task, then press the timer to stop and hand it to ${bot.name}.`
          : `Show ${bot.name} a task once. The recording is only used to learn the steps, then deleted.` }}
      </span>
      <button
        v-if="teachState === 'recording'"
        type="button"
        class="mb-teach__timer"
        aria-label="Stop recording"
        @click="stopRecording"
      >
        <span class="mb-teach__stop" />{{ timer }}
      </button>
      <button
        v-else
        type="button"
        class="mb-teach__record"
        v-pending="teachState === 'starting'"
        :disabled="!connected"
        @click="startRecording"
      >
        <v-icon icon="$radioOn" size="16" /> Start recording
      </button>
      <button
        type="button"
        class="mb-teach__close"
        :class="{ 'mb-teach__close--recording': teachState === 'recording' }"
        :aria-label="teachState === 'recording' ? 'Cancel the recording' : 'Close the teach banner'"
        @click="dismissTeach"
      >
        <v-icon icon="$close" size="16" />
      </button>
    </div>

    <div
      class="mb-live__stage"
      :class="{ 'mb-live__stage--control': inControl, 'mb-live__stage--recording': teachState === 'recording' }"
    >
      <MercbotVncScreen
        ref="screen"
        :chat-id="chatId"
        :awake="state === 'awake'"
        :problem="problem"
        :control="inControl && !minimised"
        @retry="wake"
        @zoom="zoom = $event"
        @connected="connected = true"
        @disconnected="connected = false"
      />
    </div>

    <div v-if="phone && upright && !minimised" class="mb-live__turn" role="status">
      <v-icon icon="$screenRotation" size="48" />
      <p class="mb-live__turn-title">Turn your phone sideways</p>
      <p class="mb-live__turn-text">The computer's screen is wide. Once it's across, pinch to zoom and move it with two fingers.</p>
    </div>

    <button v-if="minimised" type="button" class="mb-live__restore" aria-label="Show this chat's computer full size" @click="emit('restore')" />

    <v-theme-provider v-show="!minimised" theme="light" with-background class="mb-live__control">
      <button v-if="zoom > 1" type="button" class="mb-live__fit" aria-label="Fit the whole screen" title="Fit the whole screen" @click="screen?.fit()">
        <v-icon icon="$fitScreen" size="18" />
      </button>
      <template v-if="inControl">
        <v-icon icon="$arrowSelectorTool" size="16" />
        <span class="mb-live__label">You have control. {{ bot ? `${bot.name} waits` : "Its bots wait" }} until you hand it back.</span>
        <button v-if="handover" type="button" class="mb-live__button mb-live__button--dark" @click="emit('done')">I'm done</button>
        <button v-else-if="!teach" type="button" class="mb-live__button" @click="emit('hand-back')">Hand back</button>
      </template>
      <template v-else>
        <v-icon icon="$visibility" size="16" />
        <span v-if="archived" class="mb-live__label">Watching · this chat is archived</span>
        <template v-else>
          <span class="mb-live__label">Watching</span>
          <button type="button" class="mb-live__button mb-live__button--dark" :disabled="!connected" @click="emit('take-over')">Take over</button>
        </template>
      </template>
    </v-theme-provider>
  </v-theme-provider>
</template>

<style scoped>
.mb-live {
  position: fixed;
  inset: 0;
  z-index: 2400;
  background: rgb(var(--v-theme-surface));
}

.mb-live__title {
  position: absolute;
  top: 12px;
  right: 104px;
  left: 102px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  overflow: hidden;
  pointer-events: none;
}

.mb-live__name {
  font-size: 14px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface));
}

.mb-live__whose {
  overflow: hidden;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-live__collapse {
  position: absolute;
  top: 12px;
  right: 16px;
}

.mb-live__minimise {
  position: absolute;
  top: 12px;
  right: 56px;
}

.mb-live__icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
}

.mb-live__icon:hover {
  background: rgba(var(--v-theme-on-surface), 0.1);
}

.mb-live__stage {
  position: absolute;
  inset: 52px 102px 60px;
  overflow: hidden;
  border-radius: 8px;
}

.mb-live__stage--control {
  outline: 2px solid rgb(var(--v-theme-link));
}

.mb-live__stage--recording {
  outline: 2px solid rgb(var(--v-theme-error));
}

.mb-teach {
  position: absolute;
  top: 6px;
  right: 102px;
  left: 102px;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 6px 0 14px;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-teach__text {
  flex: 1;
  overflow: hidden;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface));
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-teach__record,
.mb-teach__timer {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 14px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.mb-teach__record {
  background: rgb(var(--v-theme-error-container));
  color: rgb(var(--v-theme-on-error-container));
}

.mb-teach__record:disabled {
  opacity: 0.5;
  cursor: default;
}

.mb-teach__timer {
  background: rgba(var(--v-theme-error), 0.18);
  color: rgb(var(--v-theme-error));
  font-variant-numeric: tabular-nums;
}

.mb-teach__stop {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  background: rgb(var(--v-theme-error));
}

.mb-teach__close {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 14px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
}

.mb-teach__close:hover {
  background: rgba(var(--v-theme-on-surface), 0.1);
}

.mb-teach__close--recording {
  color: rgb(var(--v-theme-error));
}

.mb-live__control {
  position: absolute;
  bottom: 35px;
  left: 50%;
  display: flex;
  align-items: center;
  gap: 8px;
  width: max-content;
  max-width: calc(100% - 24px);
  min-height: 36px;
  padding: 4px 4px 4px 14px;
  border-radius: 18px;
  background: rgb(var(--v-theme-surface-container-lowest));
  box-shadow: 0 4px 12px rgba(var(--v-theme-shadow), 0.3);
  color: rgb(var(--v-theme-on-surface));
  transform: translateX(-50%) translateY(50%);
}

.mb-live__label {
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-live__button {
  flex: none;
  height: 28px;
  padding: 0 14px;
  border: 0;
  border-radius: 14px;
  background: rgb(var(--v-theme-surface-container-high));
  font: inherit;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
}

.mb-live__button--dark {
  background: rgb(var(--v-theme-inverse-surface));
  color: rgb(var(--v-theme-inverse-on-surface));
}

.mb-live__button:disabled {
  opacity: 0.5;
  cursor: default;
}

/* Minimised (D-185): a small card at the chat's top right, below its header, in the shell's frame (--mb-live-right
   keeps it left of the apps' panel and the details), over the chats but under their dialogs. The whole screen shows,
   scaled down; a click on it brings it back. */
.mb-live--mini {
  position: absolute;
  inset: auto;
  top: 64px;
  right: var(--mb-live-right, 16px);
  z-index: 1000;
  width: 320px;
  height: 236px;
  overflow: hidden;
  border-radius: 16px;
  box-shadow: var(--mb-shadow-popover);
}

.mb-live__mini-bar {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 36px;
  padding: 0 4px 0 12px;
}

.mb-live__mini-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  line-height: 1.2;
}

.mb-live__mini-text > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-live--mini .mb-live__name {
  font-size: 12px;
}

.mb-live--mini .mb-live__whose {
  font-size: 11px;
}

.mb-live--mini .mb-live__stage {
  inset: 36px 0 0;
  border-radius: 0;
  outline: 0;
  pointer-events: none;
}

.mb-live__restore {
  position: absolute;
  inset: 36px 0 0;
  border: 0;
  background: transparent;
  cursor: zoom-in;
}

.mb-live__restore:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

.mb-live__fit {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin-left: -10px;
  border: 0;
  border-radius: 14px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
}

.mb-live__fit:hover {
  background: rgba(var(--v-theme-on-surface), 0.08);
}

/* A phone (D-201): the screen fills the whole display, edge to edge. The title gives its room to the desktop; Minimise
   and Close sit on a surface of their own at the top, as the control pill does at the foot, readable over any page. */
.mb-live--phone .mb-live__stage {
  inset: 0;
  border-radius: 0;
}

.mb-live--phone .mb-live__stage--control,
.mb-live--phone .mb-live__stage--recording {
  outline-offset: -2px;
}

.mb-live--phone .mb-live__title {
  display: none;
}

.mb-live--phone .mb-live__minimise,
.mb-live--phone .mb-live__collapse {
  top: max(8px, env(safe-area-inset-top));
  z-index: 2;
  background: rgb(var(--v-theme-surface-container-lowest));
  box-shadow: 0 2px 8px rgba(var(--v-theme-shadow), 0.3);
  color: rgb(var(--v-theme-on-surface));
}

.mb-live--phone .mb-live__minimise {
  right: max(48px, calc(env(safe-area-inset-right) + 40px));
  border-radius: 16px 0 0 16px;
}

.mb-live--phone .mb-live__collapse {
  right: max(16px, calc(env(safe-area-inset-right) + 8px));
  border-radius: 0 16px 16px 0;
}

.mb-live--phone .mb-live__control {
  bottom: max(12px, env(safe-area-inset-bottom));
  z-index: 2;
  transform: translateX(-50%);
}

.mb-live--phone .mb-teach {
  z-index: 2;
}

.mb-live__turn {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(var(--v-theme-surface), 0.94);
  color: rgb(var(--v-theme-on-surface));
  text-align: center;
}

.mb-live__turn-title {
  margin: 0;
  font-size: 22px;
  line-height: 28px;
}

.mb-live__turn-text {
  max-width: 320px;
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}

@media (max-width: 599px) {
  .mb-live--mini {
    width: 208px;
    height: 166px;
  }
}
</style>
