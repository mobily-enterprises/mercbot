<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import AppTile from "../apps/AppTile.vue";
import { appsApi, errorText } from "../apps/appsApi.js";
import { useOpenApp } from "../apps/useOpenApps.js";
import { APPS_CHANGED, appsChanged, readApps } from "../apps/usePinnedApps.js";
import MercbotAppCard from "./MercbotAppCard.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";
import { movedEnough } from "./appDrag.js";
import { HOLD_MS, UNFOLD_MS, appBubbles, updateAllApps, updatedText, useDockLift } from "./appBubbles.js";
import { BURST_MS, arrivals, burstDots, bursting, landArrivals, publishedDrafts } from "./draftArrival.js";

// Your apps as bubbles (amazing mode, P8, plan item 24; Classic keeps its sidebar and its bar of open apps): the home's
// pinned apps, the apps this person has open (a ring) and their own drafts (a dashed ring), at most six, then "more"
// and the "+" (appBubbles.js). On a computer they float down the chat's right edge above the composer; on a phone in a
// row just above it, scrolling sideways with a fading edge. While the composer has the focus they fold into one "apps"
// bubble, so they never cover what's being written (the phone's bottom stack, plan-review), and come back a second
// after it loses it. A tap opens the app the one way an app opens (D-202, useOpenApp, or shown again when it's open
// already: the shell's dock, useAppDock.js), on the stage, which grows out of the bubble tapped (useAmazingStage.js);
// putting it away shrinks it back in, and it stays open (its ring). A long press, a right click or Shift+F10 opens its
// card (MercbotAppCard.vue); on a computer, dragging one to the window's right edge keeps it beside the chats (the
// shell's MercbotAppDock). "more" opens the apps card (every bubble, and Update all for the apps with an update, whose
// bubbles sparkle); "+" puts BotApp Center on the stage (`center`). No app runtime of its own: every app runs where the
// shell already runs them.
const props = defineProps({
  // The shell's open apps (useAppDock.js): `state` ({ apps, active, beside }), `openApps` and `press`.
  dock: { type: /** @type {import("vue").PropType<ReturnType<typeof import("./useAppDock.js").useAppDock>>} */ (Object), required: true },
  me: { type: String, default: "" },
  phone: { type: Boolean, default: false },
  // How wide the app kept beside the chats is (0 with none): a computer's bubbles float left of it.
  besideWidth: { type: Number, default: 0 }
});
const emit = defineEmits(["center"]);

// The home's apps, as BotApp Center reads them (one read for every part asking at the same moment), and again whenever
// they change. Until the first read the apps open on this device float alone; a read that fails keeps what floats and
// says so in the apps card, with Try again.
const home = shallowRef({ apps: [], pins: [], canManage: false });
const read = ref(false);
const problem = ref("");
let reads = 0;
async function load() {
  const turn = ++reads;
  try {
    const { asked, answer } = readApps();
    const result = await answer;
    if (turn !== reads) return;
    home.value = { apps: result.apps || [], pins: (result.pins || []).map(String), canManage: result.canManage === true };
    // An open app the home no longer has leaves (D-202), as the sidebar's read does in Classic.
    props.dock.openApps.keepKnown(home.value.apps, asked);
    problem.value = "";
  } catch (error) {
    if (turn === reads) problem.value = errorText(error, "The home's apps couldn't load.");
  } finally {
    if (turn === reads) read.value = true;
  }
}

const bubbles = computed(() => appBubbles({
  apps: home.value.apps, pins: home.value.pins, open: props.dock.state.apps, active: props.dock.state.active, me: props.me
}));
// A new draft arriving (plan item 26, draftArrival.js): its bubble flies out of the draft card that has just come, once
// it's drawn; a draft published here bursts with eight dots round its bubble as its ring turns solid.
const bubbleElements = new Map();
const keepBubble = (slug) => (element) => (element ? bubbleElements.set(slug, element) : bubbleElements.delete(slug));
watch(() => [arrivals.value, bubbles.value.shown.map((bubble) => bubble.slug).join()], () => landArrivals((slug) => bubbleElements.get(slug)), { flush: "post" });
const BURST = burstDots(40);
// Counted once a burst is over, so it's drawn no more.
const burstsOver = ref(0);
let burstEnds = null;
watch(() => Object.values(publishedDrafts).map((published) => published.at).join(), () => {
  clearTimeout(burstEnds);
  burstEnds = setTimeout(() => { burstsOver.value += 1; }, BURST_MS);
});
const burstsOn = (slug) => burstsOver.value >= 0 && bursting(slug);

// A loose arc down the right edge: the middle ones lean out a little.
const arcOf = (at, count) => (props.phone || count < 3 ? 0 : -Math.round(10 * Math.sin((Math.PI * at) / (count - 1))));

// Folding while the person types on a phone (its keyboard up, plan.md's phone bottom stack): the composer's focus, back a
// second after it goes. A computer's bubbles stay, beside the chat, and Tab goes on from the composer to them.
const typing = ref(false);
let unfold = null;
function focusMoved(event) {
  if (!props.phone && !typing.value) return;
  if (!(event.target instanceof Element) || !event.target.closest(".mb-composer__input")) return;
  clearTimeout(unfold);
  if (event.type === "focusin") typing.value = true;
  else unfold = setTimeout(() => { typing.value = false; }, UNFOLD_MS);
}
// A phone's row lies over the chat's foot, above its composer: the chat's column ends that much higher
// (--mb-bubbles-row, MercbotChatPanel.vue), so its last message, or a card at its end, scrolls clear of the bubbles.
// Folded while the person types, the row is one bubble beside the box and takes nothing.
const row = ref(null);
// A phone's row sits on the chat's dock, over the composer and whatever stacks above it (a notice, a banner), never over
// them (rowLift); a computer's column keeps its place above the composer.
const bubblesRoot = ref(null);
const lift = useDockLift(bubblesRoot, () => props.phone);
const placeStyle = computed(() => {
  if (props.phone) return lift.value == null ? undefined : { "--mb-bubbles-lift": `${lift.value}px` };
  return props.besideWidth ? { "--mb-bubbles-beside": `${props.besideWidth}px` } : undefined;
});
let rowSizes = null;
const ROW_VAR = "--mb-bubbles-row";
function noteRow() {
  const height = props.phone && !typing.value && row.value ? row.value.offsetHeight : 0;
  if (height) document.documentElement.style.setProperty(ROW_VAR, `${height}px`);
  else document.documentElement.style.removeProperty(ROW_VAR);
}
watch(() => [props.phone, typing.value], noteRow, { flush: "post" });
onMounted(() => {
  rowSizes = new ResizeObserver(noteRow);
  if (row.value) rowSizes.observe(row.value);
  noteRow();
  load();
  window.addEventListener(APPS_CHANGED, load);
  window.addEventListener("focusin", focusMoved);
  window.addEventListener("focusout", focusMoved);
});
onBeforeUnmount(() => {
  rowSizes?.disconnect();
  document.documentElement.style.removeProperty(ROW_VAR);
  clearTimeout(unfold);
  clearTimeout(holding);
  clearTimeout(burstEnds);
  window.removeEventListener(APPS_CHANGED, load);
  window.removeEventListener("focusin", focusMoved);
  window.removeEventListener("focusout", focusMoved);
});

// The screen an app opens at: a draft never published opens its draft, as BotApp Center's tile does.
const screenOf = (bubble) => (bubble.draft ? `/apps/${bubble.slug}?version=draft` : "");
const openApp = useOpenApp();
/** A bubble tapped: its app on the stage, shown again where it was left when it's open. */
function open(bubble) {
  if (bubble.open) props.dock.openApps.show(bubble.slug);
  else openApp(bubble.app, screenOf(bubble));
}

// The card: by a long press (a finger's, as the bar of open apps holds), a right click or Shift+F10.
const carded = shallowRef(null);
const offer = (bubble) => {
  appsOpen.value = false;
  carded.value = bubble;
};
let holding = null;
let held = false;
let pressed = null;
const dragging = ref(null);
/** The window's right edge a dragged bubble is let go at to keep its app beside the chats, in px. */
const EDGE = 32;
function press(bubble, event) {
  held = false;
  pressed = { bubble, x: event.clientX, y: event.clientY };
  // Its page starts loading as it's pressed, so the tap that follows shows it sooner (Speed pass).
  if (event.button === 0 && bubble.open) props.dock.press(bubble.slug);
  else if (event.button === 0) props.dock.openApps.press(bubble.app, screenOf(bubble));
  if (!props.phone && event.pointerType !== "touch") {
    event.currentTarget.setPointerCapture(event.pointerId);
    return;
  }
  clearTimeout(holding);
  holding = setTimeout(() => {
    held = true;
    props.dock.openApps.letGo(bubble.slug);
    offer(bubble);
  }, HOLD_MS);
}
function move(event) {
  if (!pressed || !movedEnough(pressed, event)) return;
  clearTimeout(holding);
  if (props.phone || event.pointerType === "touch") return;
  dragging.value = { slug: pressed.bubble.slug, dx: event.clientX - pressed.x, dy: event.clientY - pressed.y, edge: event.clientX >= window.innerWidth - EDGE };
}
function release() {
  clearTimeout(holding);
  const drag = dragging.value;
  const bubble = pressed?.bubble;
  dragging.value = null;
  pressed = null;
  if (!drag || !bubble) return;
  // The click that ends a drag doesn't also open the app.
  held = true;
  props.dock.openApps.letGo(bubble.slug);
  if (drag.edge) keepBeside(bubble);
}
function cancel() {
  clearTimeout(holding);
  if (pressed) props.dock.openApps.letGo(pressed.bubble.slug);
  dragging.value = null;
  pressed = null;
}
function tap(bubble) {
  if (held) {
    held = false;
    return;
  }
  open(bubble);
}
/** Its app kept beside the chats (a computer's), opened first when it isn't open. */
function keepBeside(bubble) {
  if (!bubble.open) props.dock.openApps.open(bubble.app, screenOf(bubble));
  props.dock.openApps.beside(bubble.slug);
}

// The apps card: every bubble, those behind "more" too, BotApp Center, and Update all for the home's owners and admins
// while an app that follows its BotApp has an update.
const appsOpen = ref(false);
const canUpdateAll = computed(() => home.value.canManage && home.value.apps.some((app) => app.templateUpdate && !app.forked));
const updatingAll = ref(false);
const updateSaid = ref({ text: "", problem: false });
async function updateAll() {
  if (updatingAll.value) return;
  updatingAll.value = true;
  updateSaid.value = { text: "", problem: false };
  try {
    const answer = await updateAllApps(appsApi.updateAll);
    updateSaid.value = { text: updatedText(answer), problem: answer.stuck.length > 0 };
  } catch (error) {
    const said = errorText(error, "The apps couldn't be updated. Try again.");
    updateSaid.value = { text: error.done ? `${said} ${error.done === 1 ? "1 app was" : `${error.done} apps were`} updated before it stopped.` : said, problem: true };
  } finally {
    updatingAll.value = false;
    appsChanged();
  }
}
function openFromCard(bubble) {
  appsOpen.value = false;
  carded.value = null;
  open(bubble);
}
function center() {
  appsOpen.value = false;
  emit("center");
}
</script>

<template>
  <div
    :class="['mb-bubbles', phone ? 'mb-bubbles--phone' : 'mb-bubbles--computer', { 'mb-bubbles--folded': typing }]"
    ref="bubblesRoot"
    :style="placeStyle"
  >
    <nav ref="row" class="mb-bubbles__float" aria-label="Your apps" :inert="typing || undefined" data-testid="app-bubbles">
      <button
        v-for="(bubble, at) in bubbles.shown"
        :key="bubble.key"
        type="button"
        :class="['mb-bubbles__bubble', { 'mb-bubbles__bubble--open': bubble.open, 'mb-bubbles__bubble--draft': bubble.draft, 'mb-bubbles__bubble--dragging': dragging?.slug === bubble.slug }]"
        :style="{ '--mb-arc': `${arcOf(at, bubbles.shown.length + 2)}px`, ...(dragging?.slug === bubble.slug ? { '--mb-drag': `${dragging.dx}px ${dragging.dy}px` } : {}) }"
        :aria-label="bubble.label"
        :aria-current="bubble.active ? 'page' : undefined"
        aria-keyshortcuts="Shift+F10"
        :data-testid="`app-bubble-${bubble.slug}`"
        :ref="keepBubble(bubble.slug)"
        @pointerdown="press(bubble, $event)"
        @pointermove="move"
        @pointerup="release"
        @pointercancel="cancel"
        @pointerleave="!dragging && cancel()"
        @contextmenu.prevent="offer(bubble)"
        @keydown.shift.f10.prevent="offer(bubble)"
        @click="tap(bubble)"
      >
        <span class="mb-bubbles__face"><AppTile :icon="bubble.icon" :color="bubble.color" :picture="bubble.picture" :size="52" /></span>
        <span v-if="bubble.update" class="mb-bubbles__sparkle" aria-hidden="true"><v-icon icon="$star" size="12" /></span>
        <span v-if="burstsOn(bubble.slug)" class="mb-bubbles__burst" aria-hidden="true">
          <span v-for="(dot, place) in BURST" :key="place" class="mb-bubbles__dot" :style="{ '--mb-dot': `${dot.x}px ${dot.y}px` }" />
        </span>
      </button>
      <button v-if="bubbles.more.length" type="button" class="mb-bubbles__bubble mb-bubbles__bubble--plain" :aria-label="`${bubbles.more.length} more apps`" data-testid="app-bubbles-more" @click="appsOpen = true">
        <span class="mb-bubbles__count" aria-hidden="true">+{{ bubbles.more.length }}</span>
      </button>
      <button type="button" class="mb-bubbles__bubble mb-bubbles__bubble--plain" aria-label="More apps: BotApp Center" data-testid="app-bubbles-center" @click="center">
        <v-icon icon="$add" size="28" />
      </button>
      <span v-if="read && !bubbles.all.length" class="mb-bubbles__empty">Your apps will float here</span>
    </nav>
    <!-- While the person types: one bubble for them all, opening the apps card. -->
    <button v-if="typing" type="button" class="mb-bubbles__bubble mb-bubbles__bubble--plain mb-bubbles__folded" aria-label="Your apps" data-testid="app-bubbles-folded" @click="appsOpen = true">
      <v-icon icon="$apps" size="24" />
    </button>
  </div>

  <MercbotDialogFrame :open="appsOpen" title="Your apps" :width="480" :frame="{ class: 'mb-bubbles-card', 'data-testid': 'apps-card' }" @close="appsOpen = false">
    <p v-if="problem" class="mb-bubbles-card__said mb-bubbles-card__said--problem" role="alert">
      {{ problem }} <MercbotPill @click="load">Try again</MercbotPill>
    </p>
    <p v-if="updateSaid.text" :class="['mb-bubbles-card__said', { 'mb-bubbles-card__said--problem': updateSaid.problem }]" :role="updateSaid.problem ? 'alert' : 'status'">{{ updateSaid.text }}</p>
    <v-list v-if="bubbles.all.length" density="comfortable" bg-color="transparent" class="mb-bubbles-card__list">
      <v-list-item v-for="bubble in bubbles.all" :key="bubble.key" :title="bubble.name" :aria-label="`Open ${bubble.label}`" @click="openFromCard(bubble)">
        <template #prepend>
          <span :class="['mb-bubbles-card__tile', { 'mb-bubbles__bubble--draft': bubble.draft }]"><AppTile :icon="bubble.icon" :color="bubble.color" :picture="bubble.picture" :size="40" /></span>
        </template>
        <template #append>
          <span v-if="bubble.update" class="mb-bubbles-card__update">Has an update</span>
          <v-btn icon="$moreHoriz" variant="text" size="small" :aria-label="`${bubble.name}'s card`" @click.stop="offer(bubble)" />
        </template>
      </v-list-item>
    </v-list>
    <p v-else-if="read" class="mb-bubbles-card__said">No apps float yet. BotApp Center has ready-made ones, or ask Mercbot to make you one.</p>
    <template #actions>
      <MercbotPill v-if="canUpdateAll" v-pending="updatingAll" data-testid="apps-card-update-all" @click="updateAll"><v-icon icon="$sync" size="16" aria-hidden="true" />{{ updatingAll ? "Updating…" : "Update all" }}</MercbotPill>
      <MercbotPill tone="dark" @click="center">BotApp Center</MercbotPill>
    </template>
  </MercbotDialogFrame>

  <MercbotAppCard
    :bubble="carded"
    :can-manage="home.canManage"
    :pins="home.pins"
    :computer="!phone"
    @close="carded = null"
    @open="openFromCard"
    @beside="keepBeside"
    @close-app="dock.openApps.close"
  />
</template>

<style scoped>
/* Over the chat, above its composer (--mb-composer-clearance, composerClearance.js), under the stage and the app on show. */
.mb-bubbles {
  position: absolute;
  bottom: calc(var(--mb-composer-clearance, 96px) + 12px);
  z-index: 12;
  pointer-events: none;
}

.mb-bubbles--computer {
  right: calc(var(--mb-bubbles-beside, 0px) + 12px + env(safe-area-inset-right));
}

.mb-bubbles--phone {
  right: 0;
  bottom: var(--mb-bubbles-lift, calc(var(--mb-composer-clearance, 96px) + 12px));
  left: 0;
}

.mb-bubbles__float {
  display: flex;
  gap: 8px;
  align-items: center;
}

.mb-bubbles--computer .mb-bubbles__float {
  flex-direction: column;
}

/* A phone's row scrolls sideways past what fits, its far edge fading so it shows there's more. It lies across the chat's
   foot, so only its bubbles take a tap (a swipe on one still scrolls the row): between them, and on its empty line, a tap
   reaches the card or message under it. */
.mb-bubbles--phone .mb-bubbles__float {
  padding: 4px max(16px, env(safe-area-inset-right)) 4px max(16px, env(safe-area-inset-left));
  overflow-x: auto;
  scrollbar-width: none;
  pointer-events: none;
  mask-image: linear-gradient(to right, rgb(var(--v-theme-on-surface)) calc(100% - 32px), transparent);
}

.mb-bubbles__bubble {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  cursor: pointer;
  pointer-events: auto;
  translate: var(--mb-arc, 0) 0;
  box-shadow: var(--mb-shadow-popover);
  -webkit-touch-callout: none;
  user-select: none;
  transition: scale 200ms cubic-bezier(0.4, 0, 0.2, 1), opacity 200ms cubic-bezier(0.4, 0, 0.2, 1);
  animation: mb-bubble-arrive 560ms cubic-bezier(0.4, 0, 0.2, 1) 1;
}

.mb-bubbles__bubble:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 3px;
}

.mb-bubbles__face {
  display: inline-flex;
  overflow: hidden;
  border-radius: 50%;
}

/* Open: a ring round it. A draft: the ring dashed. */
.mb-bubbles__bubble--open {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.mb-bubbles__bubble--draft {
  outline: 2px dashed rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.mb-bubbles__bubble--plain {
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface));
}

.mb-bubbles__bubble--dragging {
  z-index: 1;
  translate: var(--mb-drag);
  transition: none;
}

.mb-bubbles__count {
  font-size: 15px;
  font-weight: 600;
}

/* Has updates: a sparkle at its shoulder. */
.mb-bubbles__sparkle {
  position: absolute;
  top: -2px;
  right: -2px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: 2px solid rgb(var(--v-theme-surface));
  border-radius: 50%;
  background: rgb(var(--v-theme-tertiary-container));
  color: rgb(var(--v-theme-on-tertiary-container));
}

.mb-bubbles__empty {
  padding: 6px 12px;
  border-radius: 16px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  line-height: 18px;
  white-space: nowrap;
  pointer-events: none;
}

/* Down a computer's right edge the hint lies over the chat's column where the window is too narrow to leave it room (a
   tablet, a phone on its side): there the "+" alone says where apps go. */
@media (max-width: 959px) {
  .mb-bubbles--computer .mb-bubbles__empty {
    display: none;
  }
}

/* Typing: each bubble shrinks away towards the composer, and one "apps" bubble stands for them. */
.mb-bubbles--folded .mb-bubbles__bubble:not(.mb-bubbles__folded),
.mb-bubbles--folded .mb-bubbles__empty {
  opacity: 0;
  scale: 0;
  pointer-events: none;
}

.mb-bubbles__folded {
  position: absolute;
  right: 0;
  bottom: 0;
}

.mb-bubbles--phone .mb-bubbles__folded {
  right: max(16px, env(safe-area-inset-right));
}

/* Published: eight dots burst out from its middle and fade (plan item 26). */
.mb-bubbles__burst {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.mb-bubbles__dot {
  position: absolute;
  top: calc(50% - 3px);
  left: calc(50% - 3px);
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: rgb(var(--v-theme-primary));
  opacity: 0;
  animation: mb-bubble-dot 600ms cubic-bezier(0.4, 0, 0.2, 1) 1;
}

@keyframes mb-bubble-dot {
  0% { translate: 0 0; opacity: 1; }
  100% { translate: var(--mb-dot); opacity: 0; }
}

@keyframes mb-bubble-dot-shown {
  0% { opacity: 0; }
  100% { opacity: 1; }
}

@keyframes mb-bubble-arrive {
  0% { scale: 0.6; opacity: 0; }
  60% { scale: 1.08; opacity: 1; }
  100% { scale: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .mb-bubbles__bubble {
    transition: opacity 120ms linear;
    animation: none;
  }

  /* The burst as a still mark: the dots in their places, faded in, while it lasts. */
  .mb-bubbles__dot {
    translate: var(--mb-dot);
    opacity: 1;
    animation: mb-bubble-dot-shown 120ms linear 1;
  }

  .mb-bubbles--folded .mb-bubbles__bubble:not(.mb-bubbles__folded) {
    scale: 1;
  }
}

.mb-bubbles-card__said {
  margin: 0 0 8px;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-bubbles-card__said--problem {
  color: rgb(var(--v-theme-error));
}

.mb-bubbles-card__list {
  padding: 0;
}

.mb-bubbles-card__tile {
  display: inline-flex;
  margin-right: 16px;
  overflow: hidden;
  border-radius: 50%;
}

.mb-bubbles-card__update {
  margin-right: 4px;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
