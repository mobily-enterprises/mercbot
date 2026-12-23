<script setup>
import { computed, inject, nextTick, onMounted, ref, shallowRef, watch } from "vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import { CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST, cardTray } from "./chatCardHost.js";
import { LAYER_STACK_KEY, NO_LAYERS, holdFlight, swipeCloser, useLayer } from "./layerStack.js";
import { flyMercbot, rememberMercbot } from "./mercbotFlight.js";
import { growStage, shrinkStage, stageAsk, stageMercbot, stageTitle } from "./stage.js";

// The stage (amazing mode, P9): one surface over the chat for what's too big for a card: a page, the computer's live
// view, BotApp Center, My data and a table, the file browser, each its existing screen, unchanged, in the slot. It grows
// from where it was tapped (`from`, a box on the page) and shrinks back there as it's put away (stage.js). While it's
// out it has a tray of its own (chatCardHost.js), a sheet at its foot, so a form opened on it, or while it's out, is a
// card on top rather than in the chat under it; it's a layer (layerStack.js), so Back, Escape, a swipe down its bar
// and its × put it away, a card in its tray closing first. Put away, it stays drawn out of sight, so what's on it (a
// tab, a folder, a half-typed search) is as it was when it comes out again. Mercbot rides in its top corner, flying
// there as it comes out (mercbotFlight.js) and noted there as it goes, to fly back; a tap on him asks about what's on it
// (`ask`, with the line the composer starts with). Peeks and calls are on the page's top layer, over it. Classic has no
// tray and no layers: there it's a plain surface, and its forms are dialogs.
const props = defineProps({
  // Whether it's out; the view puts it away on `close`.
  open: { type: Boolean, required: true },
  // What's on it, one of stage.js STAGE_SCREENS, and its own name (a page's, a table's).
  screen: { type: String, default: "" },
  title: { type: String, default: "" },
  // Where it was tapped, as the page lays it out (getBoundingClientRect), or null to just appear.
  from: { type: Object, default: null },
  // Whether it takes a history entry of its own as it comes out (an open page has its own in the address already).
  entry: { type: Boolean, default: true },
  // Whether it draws its bar (its ×, title and Mercbot): an app brings its own header, whose close puts the stage away
  // (the app stays open), with Mercbot at its end and a swipe down it putting the stage away (AppFrame.vue), so one bar,
  // not two, each with a × and the app's name.
  bar: { type: Boolean, default: true },
  // Whether it's drawn from the start, out of sight until it first comes out: what waits on it (the open apps' frames,
  // MercbotStageHost's) is then in its place before then, never moved there as it comes out, which reloads a frame.
  drawnAway: { type: Boolean, default: false },
  // The face in its corner: Mercbot's own cloud, in his orange.
  mercbot: { type: Object, default: stageMercbot }
});
const emit = defineEmits(["close", "ask"]);

const named = computed(() => stageTitle(props.screen, props.title));
const asking = computed(() => stageAsk(props.screen, props.title));

/** The shell's places for cards (amazing mode), with its layers. @type {import("./chatCardHost.js").ChatCardHost & { layers?: typeof NO_LAYERS }} */
const cards = inject(CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST);
// The shell's layers, given with its places or on their own.
const layers = cards.layers || /** @type {typeof NO_LAYERS} */ (inject(LAYER_STACK_KEY, NO_LAYERS));
const putTray = cardTray(cards);
// Its tray while it's out, as drawn: on top of the shell's places then, off them as it's put away.
const trayShown = computed(() => Boolean(cards.on?.value) && props.open);
const trayElement = shallowRef(null);
function placeTray(element) {
  trayElement.value = element;
  putTray(element);
}
// Off the places the moment it's put away (as its tray goes too), so a form opened as it shrinks is in the chat.
watch(trayShown, (on) => {
  if (!on) placeTray(null);
}, { flush: "sync" });
// With a history entry of its own, or none (an open page has its own in the address already).
useLayer("stage", () => props.open && props.entry && Boolean(cards.on?.value), () => emit("close"), { stack: layers });
useLayer("stage", () => props.open && !props.entry && Boolean(cards.on?.value), () => emit("close"), { entry: false, stack: layers });
const swipe = swipeCloser(layers);

const surface = ref(null);
const corner = ref(null);
// Drawn from the first time it comes out (from the start, `drawnAway`), then kept; shown while it's out, and while it
// shrinks away.
const opened = ref(props.open || props.drawnAway);
const shown = ref(props.open);
let grewFrom = props.from;
let going = null;

function comeOut() {
  nextTick(() => {
    growStage(grewFrom, surface.value);
    holdFlight(layers, flyMercbot(corner.value));
  });
}

watch(() => props.open, (open) => {
  going = null;
  if (open) {
    grewFrom = props.from;
    opened.value = true;
    shown.value = true;
    comeOut();
    return;
  }
  rememberMercbot(corner.value);
  const move = shrinkStage(grewFrom, surface.value);
  if (!move) {
    shown.value = false;
    return;
  }
  going = move;
  const gone = () => {
    if (going === move) shown.value = false;
  };
  move.addEventListener("finish", gone, { once: true });
  move.addEventListener("cancel", gone, { once: true });
});
onMounted(() => {
  if (props.open) comeOut();
});

/** Its ×: puts it away, as Back does. */
function putAway() {
  emit("close");
}

/** A tap on Mercbot in its corner: asks him about what's on it. */
function ask() {
  const { screen, title, line } = asking.value;
  emit("ask", { screen, title, line });
}
</script>

<template>
  <section
    v-if="opened"
    ref="surface"
    :class="['mb-stage', { 'mb-stage--away': !shown }]"
    :aria-label="named"
    :aria-hidden="shown ? undefined : 'true'"
    :inert="!shown || undefined"
  >
    <header v-if="bar" class="mb-stage__bar" @touchstart.passive="swipe.start" @touchend="swipe.end">
      <MercbotIconButton icon="$close" :label="`Put ${named} away`" @click="putAway" />
      <h2 class="mb-stage__title">{{ named }}</h2>
      <button ref="corner" type="button" class="mb-stage__mercbot" :aria-label="asking.label" @click="ask">
        <!-- Still while it's away: out of sight, his eyes don't glance (a page at rest moves nothing it doesn't show). -->
        <MercbotAvatar :bot="mercbot" :size="32" :still="!shown" />
      </button>
    </header>
    <div class="mb-stage__body"><slot /></div>
    <div v-if="trayShown" :ref="placeTray" class="mb-stage__cards" />
  </section>
</template>

<style scoped>
/* Over the chat it's drawn in, under the shell's scrim and the page's top layer (peeks, calls, menus). */
.mb-stage {
  position: absolute;
  inset: 0;
  z-index: 19;
  display: flex;
  flex-direction: column;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  background: rgb(var(--v-theme-background));
  transform-origin: center;
}

.mb-stage--away {
  display: none;
}

.mb-stage__bar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
}

.mb-stage__title {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Its ×, a finger's target at every size, as Mercbot's corner is (plan.md: tap targets at least 44 px). */
.mb-stage__bar :deep(.mb-icon-button) {
  min-width: 44px;
  min-height: 44px;
}

.mb-stage__mercbot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  border-radius: 50%;
}

.mb-stage__mercbot:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.mb-stage__body {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

/* Its cards: a sheet at its foot, over what's on it, as tall as the cards in it and no taller than most of the stage. */
.mb-stage__cards {
  position: absolute;
  right: 0;
  bottom: env(safe-area-inset-bottom);
  left: 0;
  max-height: 80%;
  overflow-y: auto;
  padding: 0 16px;
}

.mb-stage__cards:not(:empty) {
  padding-block: 12px 16px;
  border-radius: 16px 16px 0 0;
  background: rgb(var(--v-theme-surface-container-low));
  box-shadow: var(--mb-shadow-popover);
}
</style>
