<script setup>
import { ref } from "vue";
import AppTile from "../apps/AppTile.vue";
import { useAppFrames } from "../apps/useAppFrames.js";

// The apps kept open over the chats on a phone (D-185): a slim bar at the bottom with the chats first and each open app
// after, in the order they were opened. Tapping one shows it, where it was left; pressing and holding one (or a right
// click) offers to close it or open it on its own. The app on show fills the space above the bar; its own close button
// comes back to the chats and keeps it open. The apps used last keep their page loaded (`live`).
const props = defineProps({
  // The open apps (useOpenApps): { slug, name, icon, color, picture, path }, in the order they were opened.
  apps: { type: Array, required: true },
  // The app on show, or "" for the chats.
  active: { type: String, required: true },
  live: { type: Array, required: true },
  // The home's own page address, `/w/<home>`, that every app's path is inside.
  homeBase: { type: String, required: true },
  // Another chat has news: a dot on the chats' button.
  otherNews: { type: Boolean, default: false }
});
const emit = defineEmits(["show", "close", "hide", "told", "full", "go"]);

const { sources, framed, keepFrame } = useAppFrames(props, { on: "phone", emit });

// Press and hold: the menu for that app, at its button; the tap that ends the hold doesn't also switch.
const HOLD_MS = 500;
const menu = ref({ open: false, app: null, target: null });
let holding = null;
let held = false;
function hold(app, event) {
  held = false;
  const target = event.currentTarget;
  clearTimeout(holding);
  holding = setTimeout(() => {
    held = true;
    menu.value = { open: true, app, target };
  }, HOLD_MS);
}
const letGo = () => clearTimeout(holding);
function tap(slug) {
  if (held) {
    held = false;
    return;
  }
  emit("show", slug);
}
const offer = (app, event) => { menu.value = { open: true, app, target: event.currentTarget }; };
</script>

<template>
  <div v-show="active" class="mb-switcher__layer">
    <iframe
      v-for="app in framed"
      v-show="app.slug === active"
      :key="app.slug"
      :ref="keepFrame(app.slug)"
      :src="sources[app.slug]"
      :title="app.name"
      class="mb-switcher__frame"
      allow="clipboard-read; clipboard-write; fullscreen"
      :data-testid="`switcher-frame-${app.slug}`"
    />
  </div>
  <nav class="mb-switcher" aria-label="Chats and open apps">
    <button
      type="button"
      class="mb-switcher__item"
      :class="{ 'mb-switcher__item--on': !active }"
      :aria-current="!active ? 'page' : undefined"
      aria-label="Chats"
      data-testid="switcher-chats"
      @click="emit('show', '')"
    >
      <span class="mb-switcher__pill"><v-icon icon="$chat" size="22" /></span>
      <span v-if="otherNews" class="mb-switcher__dot" aria-hidden="true" />
    </button>
    <button
      v-for="app in apps"
      :key="app.slug"
      type="button"
      class="mb-switcher__item"
      :class="{ 'mb-switcher__item--on': app.slug === active }"
      :aria-current="app.slug === active ? 'page' : undefined"
      :aria-label="`${app.name}. Press and hold for more`"
      :data-testid="`switcher-${app.slug}`"
      @pointerdown="hold(app, $event)"
      @pointerup="letGo"
      @pointercancel="letGo"
      @pointerleave="letGo"
      @contextmenu.prevent="offer(app, $event)"
      @click="tap(app.slug)"
    >
      <span class="mb-switcher__pill">
        <AppTile :icon="app.icon || 'apps'" :color="app.color || 'secondary'" :picture="app.picture || null" :size="26" />
      </span>
    </button>
    <v-menu v-model="menu.open" :target="menu.target" location="top" content-class="mb-popover">
      <v-list v-if="menu.app" density="compact">
        <v-list-subheader>{{ menu.app.name }}</v-list-subheader>
        <v-list-item prepend-icon="$fullscreen" title="Open full screen" @click="emit('full', menu.app.slug)" />
        <v-list-item prepend-icon="$close" title="Close app" @click="emit('close', menu.app.slug)" />
      </v-list>
    </v-menu>
  </nav>
</template>

<style scoped>
/* Over the shell's frame, which the bar below it shortens: the shell (fixed, padded clear of a phone's notch and home
   bar) is what it's placed in, so it keeps clear of them the same way. */
.mb-switcher__layer {
  position: absolute;
  top: env(safe-area-inset-top, 0);
  right: env(safe-area-inset-right, 0);
  bottom: calc(56px + env(safe-area-inset-bottom, 0));
  left: env(safe-area-inset-left, 0);
  z-index: 15;
  background: rgb(var(--v-theme-surface));
}

.mb-switcher__frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}

.mb-switcher {
  display: flex;
  flex: none;
  gap: 4px;
  align-items: center;
  height: 56px;
  padding: 0 8px;
  overflow-x: auto;
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-surface-container));
  scrollbar-width: none;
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
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

.mb-switcher__pill {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 36px;
  border-radius: 18px;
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
  top: 8px;
  right: 10px;
  width: 8px;
  height: 8px;
  border: 2px solid rgb(var(--v-theme-surface-container));
  border-radius: 50%;
  background: rgb(var(--v-theme-link));
}
</style>
