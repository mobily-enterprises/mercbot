<script setup>
import { computed } from "vue";
import AppTile from "../apps/AppTile.vue";
import { useAppFrames } from "../apps/useAppFrames.js";
import { emitResizeDrag } from "./pointerDrag.js";

// The apps kept open beside the chats on a computer (D-185): a tab each, in the order they were opened, the one on show
// below. The apps used last keep their page loaded in a frame of its own (`live`), so moving between tabs is instant and
// each is where it was left; one not live reopens at its last screen. Each app tells the panel its name and where it is,
// and its close button closes its tab here (appEmbed.js).
const props = defineProps({
  // The open apps (useOpenApps): { slug, name, icon, color, picture, path }, in the order they were opened.
  apps: { type: Array, required: true },
  active: { type: String, required: true },
  // The slugs whose page stays loaded.
  live: { type: Array, required: true },
  // The home's own page address, `/w/<home>`, that every app's path is inside.
  homeBase: { type: String, required: true },
  width: { type: Number, required: true }
});
const emit = defineEmits(["show", "close", "hide", "told", "window", "full", "resize", "go"]);

const { sources, framed, keepFrame } = useAppFrames(props, { emit });
const current = computed(() => props.apps.find((app) => app.slug === props.active) || null);
</script>

<template>
  <aside class="mb-dock" :style="{ width: `${width}px` }" aria-label="Open apps">
    <div class="mb-dock__head">
      <v-tabs
        :model-value="active"
        class="mb-dock__tabs"
        density="compact"
        show-arrows
        color="primary"
        @update:model-value="emit('show', $event)"
      >
        <!-- A tab is a button, so its × is for the mouse only; the keyboard closes the focused tab with Delete, and the
             ⋮ has Close. -->
        <v-tab
          v-for="app in apps"
          :key="app.slug"
          :value="app.slug"
          class="mb-dock__tab"
          aria-keyshortcuts="Delete"
          :data-testid="`dock-tab-${app.slug}`"
          @keydown.delete.prevent="emit('close', app.slug)"
        >
          <AppTile :icon="app.icon || 'apps'" :color="app.color || 'secondary'" :picture="app.picture || null" :size="20" />
          <span class="mb-dock__name">{{ app.name }}</span>
          <span class="mb-dock__close" aria-hidden="true" :title="`Close ${app.name}`" @click.stop="emit('close', app.slug)">
            <v-icon icon="$close" size="16" />
          </span>
        </v-tab>
      </v-tabs>
      <v-menu v-if="current" location="bottom end" content-class="mb-popover">
        <template #activator="{ props: menu }">
          <v-btn v-bind="menu" icon="$moreVert" variant="text" size="small" :aria-label="`More for ${current.name}`" />
        </template>
        <v-list density="compact">
          <v-list-item prepend-icon="$openInNew" title="Open in new window" @click="emit('window', current.slug)" />
          <v-list-item prepend-icon="$fullscreen" title="Open full screen" @click="emit('full', current.slug)" />
          <v-list-item prepend-icon="$close" :title="`Close ${current.name}`" @click="emit('close', current.slug)" />
          <v-divider class="my-1" />
          <v-list-item title="Hide apps" subtitle="Open one again from the sidebar" @click="emit('hide')" />
        </v-list>
      </v-menu>
    </div>
    <div class="mb-dock__body">
      <iframe
        v-for="app in framed"
        v-show="app.slug === active"
        :key="app.slug"
        :ref="keepFrame(app.slug)"
        :src="sources[app.slug]"
        :title="app.name"
        class="mb-dock__frame"
        allow="clipboard-read; clipboard-write; fullscreen"
        :data-testid="`dock-frame-${app.slug}`"
      />
    </div>
    <div
      class="mb-dock__resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize open apps"
      @pointerdown.prevent="emitResizeDrag($event, emit)"
    />
  </aside>
</template>

<style scoped>
.mb-dock {
  position: relative;
  display: flex;
  flex: none;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  border-left: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-surface));
}

.mb-dock__head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding-right: 4px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}

.mb-dock__tabs {
  flex: 1;
  min-width: 0;
}

.mb-dock__tab {
  gap: 8px;
  max-width: 220px;
  padding-inline: 12px 4px;
  text-transform: none;
  letter-spacing: normal;
}

.mb-dock__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-dock__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-dock__close:hover {
  background: rgba(var(--v-theme-on-surface), 0.08);
}

.mb-dock__body {
  position: relative;
  flex: 1;
  min-height: 0;
}

.mb-dock__frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: rgb(var(--v-theme-surface));
}

.mb-dock__resize {
  position: absolute;
  top: 0;
  bottom: 0;
  left: -4px;
  z-index: 2;
  width: 7px;
  cursor: col-resize;
  touch-action: none;
}
</style>
