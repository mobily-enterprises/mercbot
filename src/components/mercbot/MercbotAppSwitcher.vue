<script setup>
import { inject, nextTick, onBeforeUnmount, ref, watch } from "vue";
import AppTile from "../apps/AppTile.vue";
import { frameKey, useAppFrames } from "../apps/useAppFrames.js";
import { neighbourOf } from "../apps/useOpenApps.js";
import MercbotTooltip from "./MercbotTooltip.vue";
import MercbotMenu from "./MercbotMenu.vue";
import { pressMoved } from "./appDrag.js";
import { NO_STAGE_ASK, STAGE_ASK_KEY } from "./stage.js";

// The bar of open apps at the foot of the home's page (D-185, D-202), on a phone and a computer alike: the chats first,
// then each open app in the order it was opened. Tapping one shows it on its own screen, above the bar, where it was
// left; its own close button comes back to the chats and keeps it open. Pressing and holding one (or a right click)
// offers to close it. On a computer an app can also be kept beside the chats: drag its icon onto the drop target that
// shows on the right, or choose Keep beside the chats from its menu; it then lives in the panel beside the chats
// (MercbotAppDock) and its icon here says so. The apps used last keep their page loaded (`live`). The app pressed in
// the sidebar or here and about to open (`opening`) has its frame started as it's pressed, hidden until the click shows
// it (useAppFrames); until an app is open the bar itself doesn't show.
const props = defineProps({
  // The open apps (useOpenApps): { slug, name, icon, color, picture, path }, in the order they were opened.
  apps: { type: Array, required: true },
  // The app on show on its own screen, or "" for the chats.
  active: { type: String, required: true },
  // The app kept beside the chats (a computer's), or "".
  beside: { type: String, default: "" },
  live: { type: Array, required: true },
  // The home's own page address, `/w/<home>`, that every app's path is inside.
  homeBase: { type: String, required: true },
  // Another chat has news: a dot on the chats' button.
  otherNews: { type: Boolean, default: false },
  // A computer's: dragging an app beside the chats, its close on hover, its tooltip.
  computer: { type: Boolean, default: false },
  // An app beside the chats is being dragged back here: the bar says it takes it.
  receiving: { type: Boolean, default: false },
  // How wide the panel beside the chats is (0 with none, or where it floats): the app on show leaves it in view.
  besideWidth: { type: Number, default: 0 },
  // The app pressed and about to open (useOpenApps' `pressing`), or none.
  opening: { type: Object, default: null },
  // Amazing mode (plan item 24): its bubbles (MercbotAppBubbles.vue) take this bar's place, and the app on show is on
  // the stage: its frames are moved into the stage's place for them (`staged`, once the stage is drawn), where they stay.
  bubbles: { type: Boolean, default: false },
  staged: { type: Boolean, default: false }
});
// "press" (slug) as an app whose page isn't loaded is pressed, and "let-go" (slug) when that press won't be a tap.
const emit = defineEmits(["show", "close", "hide", "told", "go", "beside", "press", "let-go"]);

// The layer shows the apps on their own screen; the one beside the chats has its frame there instead.
const layerProps = {
  get apps() {
    return props.apps.filter((app) => app.slug !== props.beside);
  },
  get live() {
    return props.live;
  },
  get homeBase() {
    return props.homeBase;
  },
  get pressed() {
    return props.opening;
  }
};
// Only the app on show is shown; the others, and all of them while the chats show, are told they're hidden.
// On amazing mode's stage (`staged`) its frames are told so: their header is the stage's bar there, whose Mercbot, tapped,
// asks about the app as the stage's own bar does (STAGE_ASK_KEY, the shell's stage).
const askAboutStage = /** @type {() => void} */ (inject(STAGE_ASK_KEY, NO_STAGE_ASK));
const fromFrames = (name, ...args) => (name === "ask" ? askAboutStage() : emit(name, ...args));
const { sources, framed, keepFrame } = useAppFrames(layerProps, { on: "layer", onStage: () => props.staged, emit: fromFrames, shown: (slug) => slug === props.active });

// Press and hold: the menu for that app, at its button; the tap that ends the hold doesn't also switch.
const HOLD_MS = 500;
const appMenu = ref({ open: false, app: null, target: null });
let holding = null;
let held = false;
const letGo = () => clearTimeout(holding);
const offer = (app, event) => { appMenu.value = { open: true, app, target: event.currentTarget }; };

// The keyboard's focus in the bar (D-202). Each button, by its app's slug ("" the chats'). Closing an app from the bar
// (Delete, its menu, its ×) moves the focus to the next app, else the one before, else the chats. The focus that was in
// an app that leaves the screen (its own Back to chats, Back to the bar beside the chats, its own close there) or in the
// menu as it closes (Escape) comes back to the app's button, or the chats' when the app has closed (from the menu, Close
// app has already moved it on).
const buttons = new Map();
const keepButton = (slug) => (element) => (element ? buttons.set(slug, element) : buttons.delete(slug));
const focusButton = (slug) => nextTick(() => (buttons.get(slug) || buttons.get(""))?.focus());
const layer = ref(null);
const focusLost = (around = null) => {
  const focused = document.activeElement;
  return !focused || focused === document.body || Boolean(around?.contains(focused));
};
function close(slug) {
  const next = neighbourOf(props.apps, slug);
  emit("close", slug);
  focusButton(next);
}
watch(() => props.active, (now, before) => {
  if (before && !now && focusLost(layer.value)) focusButton(before);
});
watch(() => props.beside, (now, before) => {
  if (before && !now && focusLost()) focusButton(before);
});
watch(() => appMenu.value.open, (open) => {
  const { app } = appMenu.value;
  if (!open && app && (focusLost() || document.activeElement.closest(".v-overlay__content"))) nextTick(() => buttons.get(app.slug)?.focus());
});

// A computer's drag of an app's icon: once it has moved far enough, a picture of the icon follows the pointer and the
// drop target shows; let go over it, the app goes beside the chats.
const dragging = ref(null);
const dropZone = ref(null);
let pressed = null;
function press(app, event) {
  held = false;
  pressed = { app, x: event.clientX, y: event.clientY, target: event.currentTarget };
  if (props.computer && event.pointerType !== "touch") {
    event.currentTarget.setPointerCapture(event.pointerId);
    return;
  }
  clearTimeout(holding);
  holding = setTimeout(() => {
    held = true;
    emit("let-go", app.slug);
    offer(app, { currentTarget: pressed.target });
  }, HOLD_MS);
}
// An app whose page isn't loaded starts loading as it's pressed: the tap that follows shows it.
function pressDown(app, event) {
  if (event.button === 0 && !props.live.includes(app.slug)) emit("press", app.slug);
  press(app, event);
}
function move(event) {
  if (!pressed) return;
  const next = pressMoved({ computer: props.computer, pointerType: event.pointerType, dragging: Boolean(dragging.value), from: pressed, to: event });
  if (next === "cancel-hold") letGo();
  if (next === "drag" && !dragging.value) emit("let-go", pressed.app.slug);
  if (next === "drag") dragging.value = { app: pressed.app, x: event.clientX, y: event.clientY, over: overDropZone(event) };
}
function overDropZone(event) {
  const zone = dropZone.value?.getBoundingClientRect();
  return Boolean(zone) && event.clientX >= zone.left && event.clientX <= zone.right && event.clientY >= zone.top && event.clientY <= zone.bottom;
}
function release(event) {
  letGo();
  const drag = dragging.value;
  dragging.value = null;
  pressed = null;
  if (!drag) return;
  // The click that ends a drag doesn't also show the app.
  held = true;
  if (overDropZone(event)) emit("beside", drag.app.slug);
}
function cancel() {
  if (pressed) emit("let-go", pressed.app.slug);
  letGo();
  dragging.value = null;
  pressed = null;
}
// Escape drops a drag where it started; the click that ends it doesn't show the app.
function escapeDrag(event) {
  if (event.key !== "Escape") return;
  cancel();
  held = true;
}
watch(() => Boolean(dragging.value), (on) => {
  if (on) window.addEventListener("keydown", escapeDrag);
  else window.removeEventListener("keydown", escapeDrag);
});
// A bar gone mid-hold (the home closed, the page left) ends the hold with it: no menu opens after.
onBeforeUnmount(() => {
  window.removeEventListener("keydown", escapeDrag);
  letGo();
});
function tap(slug) {
  if (held) {
    held = false;
    return;
  }
  emit("show", slug);
}
// Each app's name for a screen reader: whether it's beside the chats, and how to reach its menu (Shift+F10 is the
// keyboard's right click); one already beside the chats isn't told to go there.
function appLabel(app) {
  if (!props.computer) return `${app.name}. Press and hold for more`;
  if (app.slug === props.beside) return `${app.name}, beside the chats. Right click or Shift+F10 for more`;
  return `${app.name}. Drag it to the right to keep it beside the chats; right click or Shift+F10 for more`;
}
</script>

<template>
  <!-- Here, or on amazing mode's stage (MercbotStageHost's `#mb-stage-app`): moved once, as a frame moved reloads. -->
  <Teleport :key="staged ? 'stage' : 'here'" to="#mb-stage-app" :disabled="!staged" :defer="bubbles">
    <div v-show="active" ref="layer" :class="['mb-switcher__layer', { 'mb-switcher__layer--staged': staged }]" :style="besideWidth && !staged ? { right: `${besideWidth}px` } : undefined">
      <iframe
        v-for="app in framed"
        v-show="app.slug === active"
        :key="frameKey(app)"
        :ref="keepFrame(app.slug)"
        :src="sources[app.slug]"
        :title="app.name"
        class="mb-switcher__frame"
        allow="clipboard-read; clipboard-write; fullscreen"
        :data-testid="`switcher-frame-${app.slug}`"
        :data-tour="`app-frame-${app.slug}`"
      />
    </div>
  </Teleport>
  <!-- While an app's icon is dragged on a computer: where to drop it to keep it beside the chats. -->
  <div v-if="dragging" ref="dropZone" class="mb-switcher__drop" :class="{ 'mb-switcher__drop--over': dragging.over }" data-testid="beside-drop">
    <v-icon icon="$sideNavigation" size="28" />
    <span>Drop here to keep it beside the chats</span>
  </div>
  <div v-if="dragging" class="mb-switcher__ghost" :style="{ left: `${dragging.x}px`, top: `${dragging.y}px` }" aria-hidden="true">
    <AppTile :icon="dragging.app.icon || 'apps'" :color="dragging.app.color || 'secondary'" :picture="dragging.app.picture || null" :size="32" />
  </div>
  <nav v-if="apps.length && !bubbles" class="mb-switcher" :class="{ 'mb-switcher--receiving': receiving }" aria-label="App switcher" data-app-bar data-tour="app-bar">
    <span v-if="receiving" class="mb-switcher__receive">Drop here to put it back in the bar</span>
    <MercbotTooltip text="Chats" location="top">
      <template #default="{ props: tip }">
        <button
          v-bind="computer ? tip : {}"
          type="button"
          class="mb-switcher__item"
          :class="{ 'mb-switcher__item--on': !active }"
          :aria-current="!active ? 'page' : undefined"
          :aria-label="otherNews ? 'Chats, new messages' : 'Chats'"
          data-testid="switcher-chats"
          :ref="keepButton('')"
          @click="emit('show', '')"
        >
          <span class="mb-switcher__pill"><v-icon icon="$chat" size="22" /></span>
          <span v-if="otherNews" class="mb-switcher__dot" aria-hidden="true" />
        </button>
      </template>
    </MercbotTooltip>
    <MercbotTooltip v-for="app in apps" :key="app.slug" :text="app.name" location="top">
      <template #default="{ props: tip }">
        <button
          v-bind="computer ? tip : {}"
          type="button"
          class="mb-switcher__item"
          :class="{ 'mb-switcher__item--on': app.slug === active }"
          :aria-current="app.slug === active ? 'page' : undefined"
          :aria-label="appLabel(app)"
          aria-keyshortcuts="Delete Shift+F10"
          :data-testid="`switcher-${app.slug}`"
          :data-tour="`app-bar-${app.slug}`"
          :ref="keepButton(app.slug)"
          @pointerdown="pressDown(app, $event)"
          @pointermove="move"
          @pointerup="release"
          @pointercancel="cancel"
          @pointerleave="letGo"
          @contextmenu.prevent="offer(app, $event)"
          @keydown.delete.prevent="close(app.slug)"
          @keydown.shift.f10.prevent="offer(app, $event)"
          @click="tap(app.slug)"
        >
          <span class="mb-switcher__pill">
            <AppTile :icon="app.icon || 'apps'" :color="app.color || 'secondary'" :picture="app.picture || null" :size="24" />
          </span>
          <span v-if="app.slug === beside" class="mb-switcher__beside" aria-hidden="true"><v-icon icon="$sideNavigation" size="12" /></span>
          <span v-if="computer" class="mb-switcher__close" aria-hidden="true" :title="`Close ${app.name}`" @pointerdown.stop @click.stop="close(app.slug)">
            <v-icon icon="$close" size="12" />
          </span>
        </button>
      </template>
    </MercbotTooltip>
    <!-- A context menu: it takes the focus as it opens, so the arrows and Enter work it from the keyboard. To a screen
         reader a menu named by its app, of menu items; its heading says the same for the eye. -->
    <MercbotMenu v-model="appMenu.open" :target="appMenu.target" location="top" context-menu :label="appMenu.app?.name || ''">
      <template #default="{ menu }">
        <v-list v-if="appMenu.app" v-bind="menu" density="compact">
          <v-list-subheader aria-hidden="true">{{ appMenu.app.name }}</v-list-subheader>
          <v-list-item
            v-if="computer && appMenu.app.slug !== beside"
            role="menuitem"
            prepend-icon="$sideNavigation"
            title="Keep beside the chats"
            @click="emit('beside', appMenu.app.slug)"
          />
          <v-list-item role="menuitem" prepend-icon="$close" title="Close app" @click="close(appMenu.app.slug)" />
        </v-list>
      </template>
    </MercbotMenu>
  </nav>
</template>

<style scoped>
/* On show, an app covers the chats (and the details) above the bar; the sidebar and an app kept beside the chats stay
   in view. Placed in the shell's main column, which the bar ends. */
.mb-switcher__layer {
  position: absolute;
  inset: 0 0 48px;
  z-index: 15;
  background: rgb(var(--v-theme-surface));
}

.mb-switcher__layer--staged {
  inset: 0;
  z-index: auto;
}

.mb-switcher__frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}

.mb-switcher {
  position: relative;
  display: flex;
  flex: none;
  gap: 4px;
  align-items: center;
  height: 48px;
  padding: 0 8px;
  overflow-x: auto;
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-surface-container));
  scrollbar-width: none;
}

.mb-switcher--receiving {
  outline: 2px dashed rgb(var(--v-theme-primary));
  outline-offset: -4px;
  background: rgb(var(--v-theme-primary-container));
}

.mb-switcher__receive {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-primary-container));
  pointer-events: none;
}

.mb-switcher__item {
  position: relative;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 48px;
  padding: 0;
  border: 0;
  border-radius: 24px;
  background: none;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
  -webkit-touch-callout: none;
  user-select: none;
}

.mb-switcher__item:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}

.mb-switcher__pill {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 32px;
  border-radius: 16px;
  transition: background-color 150ms ease;
}

.mb-switcher__item--on {
  color: rgb(var(--v-theme-on-secondary-container));
}

.mb-switcher__item--on .mb-switcher__pill {
  background: rgb(var(--v-theme-secondary-container));
}

.mb-switcher__dot {
  position: absolute;
  top: 6px;
  right: 10px;
  width: 8px;
  height: 8px;
  border: 2px solid rgb(var(--v-theme-surface-container));
  border-radius: 50%;
  background: rgb(var(--v-theme-link));
}

/* The app beside the chats: a small mark of the panel at its corner, an icon rather than a colour alone. */
.mb-switcher__beside {
  position: absolute;
  right: 6px;
  bottom: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 8px;
  background: rgb(var(--v-theme-tertiary-container));
  color: rgb(var(--v-theme-on-tertiary-container));
}

/* A computer's close, shown while the mouse is over the app; the keyboard closes the focused app with Delete. */
.mb-switcher__close {
  position: absolute;
  top: 2px;
  right: 4px;
  display: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 9px;
  background: rgb(var(--v-theme-surface-container-highest));
  color: rgb(var(--v-theme-on-surface));
}

.mb-switcher__item:hover .mb-switcher__close {
  display: flex;
}

.mb-switcher__drop {
  position: absolute;
  top: 8px;
  right: 8px;
  bottom: 56px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: center;
  justify-content: center;
  width: 40%;
  border: 2px dashed rgb(var(--v-theme-primary));
  border-radius: 12px;
  background: rgba(var(--v-theme-primary-container), 0.85);
  color: rgb(var(--v-theme-on-primary-container));
  font-size: 15px;
  font-weight: 600;
  pointer-events: none;
}

.mb-switcher__drop--over {
  border-style: solid;
  background: rgb(var(--v-theme-primary-container));
}

.mb-switcher__ghost {
  position: fixed;
  z-index: 40;
  pointer-events: none;
  transform: translate(-50%, -50%);
  filter: drop-shadow(0 4px 12px rgba(var(--v-theme-shadow), 0.12));
}

@media (prefers-reduced-motion: reduce) {
  .mb-switcher__pill {
    transition: none;
  }
}
</style>
