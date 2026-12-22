<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotVncScreen from "./MercbotVncScreen.vue";
import MercbotPasteButton from "./MercbotPasteButton.vue";
import MercbotPill from "./MercbotPill.vue";
import { enterLandscapeFullScreen, isPhone, leaveLandscapeFullScreen, pageMediaQuery } from "@/browser.js";
import { refusedWork, saidByServer } from "./accountApi.js";
import { chatsApi } from "./chatsApi.js";
import { afterStateChange, computerApi } from "./computerApi.js";
import { useSharedScreen } from "./sharedScreen.js";
import { cornerAfterKey, cornerAt } from "./livePeek.js";
import { CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST, cardTray } from "./chatCardHost.js";
import { NO_LAYERS, swipeCloser, useLayer } from "./layerStack.js";

// Live view of a chat's computer, its whole desktop (D-13, D14, D16, D-197): the computer belongs to the chat, and
// anyone who can open the chat can watch it, take it over and hand it back. Taking over and handing back are the
// shell's (they post the chat's lines); `inControl` says whether this person has it now, and offers them Paste (D-282),
// on the small picture too.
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
  minimised: { type: Boolean, default: false },
  // Which corner of the chats the small picture sits in (livePeek.js PEEK_CORNERS).
  corner: { type: String, default: "top-right" },
  // Full size on amazing mode's stage (MercbotStage.vue): in the stage rather than over the whole page, under its bar,
  // which names it and shrinks it, and with its tray for the cards.
  staged: { type: Boolean, default: false }
});
const emit = defineEmits(["close", "done", "taught", "take-over", "hand-back", "failure", "minimise", "restore", "move"]);

// The small picture moves to another corner (D-185, amended 2026-12-07): dragged by its bar, to the corner nearest
// where it's let go, or by its bar's arrow keys. While it's dragged it follows the pointer, moved by transform alone.
const dragged = ref(null);
function dragStart(event) {
  if (!props.minimised || event.button !== 0) return;
  event.currentTarget.setPointerCapture(event.pointerId);
  dragged.value = { x: event.clientX, y: event.clientY, dx: 0, dy: 0 };
}
function dragMove(event) {
  if (!dragged.value) return;
  dragged.value = { ...dragged.value, dx: event.clientX - dragged.value.x, dy: event.clientY - dragged.value.y };
}
function dragEnd(event) {
  const drag = dragged.value;
  dragged.value = null;
  if (!drag || Math.hypot(drag.dx, drag.dy) < 8) return;
  const frame = root.value?.$el?.offsetParent?.getBoundingClientRect();
  if (frame) emit("move", cornerAt(event.clientX - frame.left, event.clientY - frame.top, frame.width, frame.height));
}
function moveByKey(event) {
  const corner = cornerAfterKey(props.corner, event.key);
  if (!corner) return;
  event.preventDefault();
  if (corner !== props.corner) emit("move", corner);
}
const dragStyle = computed(() => (dragged.value ? { transform: `translate(${dragged.value.dx}px, ${dragged.value.dy}px)` } : {}));

const active = ref(true);
const root = ref(null);

/**
 * Amazing mode's cards (chatCardHost.js): full size, the view covers the chat (and on a phone it's the only thing in full
 * screen), so it has a tray of its own, a sheet at its foot, where a form opened from it (Paste into the computer, Report
 * a problem) or while it's open comes up as a card. Minimised, the chat shows, and cards go there. Classic has none.
 * @type {import("./chatCardHost.js").ChatCardHost}
 */
const cards = inject(CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST);
const putTray = cardTray(cards);
// One way out (layerStack.js): its tray is a card-tray layer while the view is full size, under the cards in it; closed
// from the top (a swipe down from the sheet's top edge) the view shrinks, as Back does. Escape goes to a card open in
// the tray first (onKey).
let trayElement = null;
function placeTray(element) {
  trayElement = element;
  putTray(element);
}
const layers = cards.layers || NO_LAYERS;
useLayer("tray", () => Boolean(cards.on?.value) && !props.minimised && !props.staged, () => emit("minimise"), { entry: false, stack: layers });
const swipe = swipeCloser(layers, { edge: true });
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
watch(() => props.minimised, (minimised) => (minimised ? leaveLandscapeFullScreen() : enterFullScreen()));
// The chat's one live picture (sharedScreen.js, plan item 11): the small screen's too, so growing and shrinking keeps it.
const { state, error, start, off, learned, reconnect } = useSharedScreen(() => props.chatId, { active });

// Why this view's wake failed: the computer went from waking back to asleep with its reason, or the wake itself was
// refused. The screen shows it with Retry instead of the start's progress, and nothing wakes it again by itself. The
// wake's answer is the computer's status: taken at once, so a computer already awake connects its screen without waiting
// for its stream's first word (D-280: a stream refused, its ticket given by another server, said nothing for a while).
const problem = ref("");
// `auto` is the view's own wake (showing the computer, or after it stopped), which a computer a person turned off
// refuses (plan item 10): it stays off, said with Turn on. A person's Turn on and Retry wake it.
function wake({ auto = false } = {}) {
  problem.value = "";
  computerApi.wake(props.chatId, ...(auto ? [{ auto: true }] : [])).then(learned, (failure) => {
    // A wake the copy refused is counted (accountApi.js refusedWork).
    if (!refusedWork(failure)) problem.value = saidByServer(failure, "Try again in a moment.");
  });
}
// Retry (D-280): the start under way or failed is taken once across servers and started again; a failure with no start
// of its own (its wake was refused) is woken again. A Retry another page took first is that one's.
function retry() {
  const id = start.value?.id;
  if (!id) {
    wake();
    return;
  }
  problem.value = "";
  computerApi.retry(props.chatId, id).then(learned, (failure) => {
    if (failure?.code !== "computer_start_retried" && !refusedWork(failure)) problem.value = saidByServer(failure, "Try again in a moment.");
  });
}

// If the computer stops while the view is open (it slept, or its server went), wake it again, unless a person turned it
// off (here or anywhere); one that didn't start says why instead.
const turningOff = ref(false);
watch(state, (current, previous) => {
  const next = afterStateChange(previous, current, error.value, Boolean(problem.value));
  if (next === "failed") problem.value = error.value;
  else if (next === "wake" && !off.value && !turningOff.value) wake({ auto: true });
});
// Off, as a person turned it (plan item 13): said plainly, with Turn on. One starting shows its steps on its screen.
const isOff = computed(() => state.value === "asleep" && Boolean(off.value) && !problem.value);

// Turn off (plan items 13 and 14): the computer goes off, then the view goes; refused (someone else is using it), it
// says why and stays.
async function turnOff() {
  if (turningOff.value) return;
  turningOff.value = true;
  try {
    learned(await computerApi.sleep(props.chatId));
    emit("close");
  } catch (failure) {
    emit("failure", failure);
  } finally {
    turningOff.value = false;
  }
}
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
  // A card open in the tray is over the view: Escape is the card's (the shell's layers close it).
  if (trayElement?.querySelector(".mb-dialog-card")) return;
  event.preventDefault();
  event.stopPropagation();
  // While the screen isn't showing, there's nothing to hand back: Escape closes the view.
  if (props.inControl && !props.handover && !props.teach && connected.value) emit("hand-back");
  else emit("close");
}

onMounted(() => {
  wake({ auto: true });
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
  window.removeEventListener("keydown", onKey, { capture: true });
  if (uprightQuery) uprightQuery.removeEventListener("change", readUpright);
  if (phone.value) leaveLandscapeFullScreen();
});
</script>

<template>
  <v-theme-provider
    theme="dark"
    with-background
    ref="root"
    class="mb-live"
    :class="{ 'mb-live--mini': minimised, [`mb-live--${corner}`]: minimised, 'mb-live--phone': phone && !minimised, 'mb-live--staged': staged && !minimised }"
    :style="minimised ? dragStyle : {}"
    :role="minimised ? 'region' : 'dialog'"
    aria-label="This chat's computer"
  >
    <!-- Minimised: a small card with the live screen, what the person is doing with it, Restore and Close. -->
    <div v-if="minimised" class="mb-live__mini-bar">
      <button
        type="button"
        class="mb-live__mini-text"
        aria-label="Move the small view: drag it, or use the arrow keys"
        title="Drag to another corner"
        @pointerdown="dragStart"
        @pointermove="dragMove"
        @pointerup="dragEnd"
        @pointercancel="dragged = null"
        @keydown="moveByKey"
      >
        <span class="mb-live__name">This chat's computer</span>
        <span class="mb-live__whose">{{ inControl ? "You have control" : "Watching" }}</span>
      </button>
      <MercbotPasteButton v-if="inControl" compact :chat-id="chatId" :disabled="!connected" @type="screen?.type($event)" />
      <button type="button" class="mb-live__icon" aria-label="Restore the live view" title="Restore" @click="emit('restore')">
        <v-icon icon="$openInFull" size="18" />
      </button>
      <button type="button" class="mb-live__icon" aria-label="Close the live view" title="Close" @click="emit('close')">
        <v-icon icon="$close" size="18" />
      </button>
    </div>
    <!-- Full size: Make small and Turn off (plan items 13 and 14), labelled; on the stage Make small puts it away. -->
    <div v-else class="mb-live__power">
      <MercbotPill @click="emit(staged ? 'close' : 'minimise')">Make small</MercbotPill>
      <MercbotPill v-pending="turningOff" :disabled="state === 'asleep'" @click="turnOff">Turn off</MercbotPill>
    </div>
    <template v-if="!minimised && !staged">
      <p class="mb-live__title">
        <span class="mb-live__name">This chat's computer</span>
        <span v-if="whose" class="mb-live__whose">{{ whose }}</span>
      </p>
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
        :problem="problem"
        :control="inControl && !minimised"
        :small="minimised"
        @retry="retry"
        @reconnect="reconnect"
        @zoom="zoom = $event"
        @connected="connected = true"
        @disconnected="connected = false"
      />
    </div>

    <!-- Off, as a person turned it: said plainly over its screen, with Turn on. -->
    <div v-if="isOff" class="mb-live__off" role="status">
      <v-icon icon="$desktopWindows" :size="minimised ? 20 : 40" />
      <p class="mb-live__off-title">The computer is off</p>
      <MercbotPill tone="dark" @click="wake()">Turn on</MercbotPill>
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
        <MercbotPasteButton v-if="!minimised" :chat-id="chatId" :disabled="!connected" :attach="root?.$el || false" @type="screen?.type($event)" />
        <MercbotPill v-if="handover" tone="dark" @click="emit('done')">I'm done</MercbotPill>
        <MercbotPill v-else-if="!teach" @click="emit('hand-back')">Hand back</MercbotPill>
      </template>
      <template v-else>
        <v-icon icon="$visibility" size="16" />
        <span v-if="archived" class="mb-live__label">Watching · this chat is archived</span>
        <template v-else>
          <span class="mb-live__label">Watching</span>
          <MercbotPill tone="dark" :disabled="!connected" @click="emit('take-over')">Take over</MercbotPill>
        </template>
      </template>
    </v-theme-provider>

    <div
      v-if="cards.on?.value && !minimised && !staged"
      :ref="placeTray"
      class="mb-live__cards"
      @touchstart.passive="swipe.start($event, $event.currentTarget.getBoundingClientRect())"
      @touchend="swipe.end"
    />
  </v-theme-provider>
</template>

<style scoped>
.mb-live {
  position: fixed;
  inset: 0;
  z-index: 2400;
  background: rgb(var(--v-theme-surface));
}

/* On the stage: inside it, under its bar, rather than over the whole page. */
.mb-live--staged {
  position: absolute;
  z-index: auto;
}

.mb-live__title {
  position: absolute;
  top: 12px;
  right: 220px;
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

.mb-live__power {
  position: absolute;
  top: 10px;
  right: 16px;
  display: flex;
  gap: 8px;
}

.mb-live__off {
  position: absolute;
  inset: 52px 102px 60px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-container-lowest));
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-live--mini .mb-live__off {
  inset: 36px 0 0;
  gap: 6px;
  border-radius: 0;
}

.mb-live__off-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface));
}

.mb-live--mini .mb-live__off-title {
  font-size: 13px;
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

.mb-live__icon:focus-visible,
.mb-live__fit:focus-visible,
.mb-teach__record:focus-visible,
.mb-teach__timer:focus-visible,
.mb-teach__close:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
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
  box-shadow: var(--mb-shadow-popover);
  color: rgb(var(--v-theme-on-surface));
  transform: translateX(-50%) translateY(50%);
}

/* Amazing mode's cards while the view is full size: a sheet rising from its foot over the screen and its controls, as
   tall as its cards up to most of the view, scrolling past that; nothing at all while it holds none. */
.mb-live__cards {
  position: absolute;
  bottom: 0;
  left: 50%;
  z-index: 3;
  width: min(560px, 100%);
  max-height: 80%;
  padding: 0 16px max(16px, env(safe-area-inset-bottom));
  overflow-y: auto;
  pointer-events: none;
  transform: translateX(-50%);
}

.mb-live__cards:has(.mb-dialog-card) {
  border-radius: 28px 28px 0 0;
  background: rgb(var(--v-theme-surface-container));
  box-shadow: var(--mb-shadow-popover);
  pointer-events: auto;
}

.mb-live__label {
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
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
  border-radius: 12px;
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
  align-items: flex-start;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  line-height: 1.2;
  text-align: left;
  cursor: grab;
  touch-action: none;
}

.mb-live__mini-text:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

/* Its corners (D-185, amended 2026-12-07): the chats' own, between the sidebar (--mb-live-left) and what's beside them
   (--mb-live-right); at the foot, above the composer (--mb-composer-clearance, composerClearance.js), never over it. */
.mb-live--top-left {
  right: auto;
  left: var(--mb-live-left, 16px);
}

.mb-live--bottom-right,
.mb-live--bottom-left {
  top: auto;
  bottom: calc(var(--mb-composer-clearance, 96px) + 12px);
}

.mb-live--bottom-left {
  right: auto;
  left: var(--mb-live-left, 16px);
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
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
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

.mb-live--phone .mb-live__power {
  top: max(8px, env(safe-area-inset-top));
  right: max(16px, calc(env(safe-area-inset-right) + 8px));
  z-index: 2;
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
