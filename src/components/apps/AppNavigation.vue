<script setup>
import { computed } from "vue";
import { useShellWindowSizeClass } from "@jskit-ai/shell-web/client/composables/useShellWindowSizeClass";
import AppNavDestination from "./AppNavDestination.vue";
import { ICON_PATHS } from "./appRuntime.js";
import { navigationParts } from "./appLists.js";
import { MOVES, SETTINGS, destinationOf, navigationKind } from "./appNavigation.js";

// An app's navigation, the platform's and chosen by the window, never by the app (D-168, Material 3's window size
// classes, JSKIT's `useShellWindowSizeClass`): in a compact window (a phone, under 600px) a navigation bar at the bottom, on the main screens only (at most five destinations); wider a navigation rail on the
// left, on every screen, its destinations from the top and Settings pinned to its foot. The current destination is the
// screen's own, or the one it belongs to below the top level (`destinationOf`). Its moves replace the open entry
// (MOVES.navigation), so they never stack.
const props = defineProps({
  definition: { type: Object, required: true },
  // The screen on show, or SETTINGS for the Settings page.
  screen: { type: String, default: "" },
  // The screens of JSKIT's trail in this app, oldest first (null for a step outside it).
  trail: { type: Array, default: () => [] },
  locationOf: { type: Function, required: true }
});

// Filled forms of the icons that have one, for the current destination (Material 3).
const FILLED = { person: "$personFilled" };
const BAR_MOST = 5;
const { isCompact } = useShellWindowSizeClass();
const kind = computed(() => navigationKind(props.definition, props.screen, isCompact.value));
const parts = computed(() => navigationParts(props.definition?.navigation?.items || []));
const current = computed(() => destinationOf(props.definition, props.screen, props.trail));
const destinations = computed(() => (kind.value === "bar" ? parts.value.everyday.slice(0, BAR_MOST) : parts.value.everyday).map((item) => ({
  key: item.screen,
  label: item.label,
  icon: ICON_PATHS[item.icon] || ICON_PATHS.apps,
  activeIcon: FILLED[item.icon] || ""
})));
const replace = MOVES.navigation === "replace";
</script>

<template>
  <nav v-if="kind === 'bar'" class="app-nav-bar" aria-label="App">
    <AppNavDestination
      v-for="destination in destinations"
      :key="destination.key"
      v-bind="destination"
      :to="locationOf(destination.key)"
      :current="current === destination.key"
      :replace="replace"
    />
  </nav>
  <nav v-else-if="kind === 'rail'" class="app-nav-rail" aria-label="App">
    <AppNavDestination
      v-for="destination in destinations"
      :key="destination.key"
      v-bind="destination"
      :to="locationOf(destination.key)"
      :current="current === destination.key"
      :replace="replace"
    />
    <div v-if="parts.settings.length" class="app-nav-rail__foot">
      <AppNavDestination label="Settings" icon="$settings" active-icon="$settingsFilled" :to="locationOf(SETTINGS)" :current="current === SETTINGS" :replace="replace" />
    </div>
  </nav>
</template>

<style scoped>
/* Material 3's navigation bar: 80px on surface-container across the foot of the window, above its home bar; each
   destination an equal share, its 64 by 32px indicator 12px from the top and its label 4px under it. */
.app-nav-bar {
  --app-nav-indicator-width: 64px;
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 5;
  display: flex;
  gap: 8px;
  height: calc(80px + env(safe-area-inset-bottom));
  padding: 12px 8px calc(16px + env(safe-area-inset-bottom));
  background: rgb(var(--v-theme-surface-container));
}
.app-nav-bar > :deep(.app-nav-destination) {
  flex: 1 1 0;
  min-width: 0;
}
/* Material 3's navigation rail: 80px on surface down the left of the window, beside the app's bar's foot to the
   window's; its destinations from the top 12px apart, each its 56 by 32px indicator over its label, and Settings at
   its foot. */
.app-nav-rail {
  --app-nav-indicator-width: 56px;
  position: sticky;
  top: var(--app-bar-height, 64px);
  z-index: 1;
  display: flex;
  flex: 0 0 80px;
  flex-direction: column;
  align-items: stretch;
  align-self: flex-start;
  gap: 12px;
  width: 80px;
  height: calc(100dvh - var(--app-bar-height, 64px));
  padding: 12px 0 calc(16px + env(safe-area-inset-bottom));
  overflow-y: auto;
  background: rgb(var(--v-theme-surface));
}
.app-nav-rail :deep(.app-nav-destination) {
  min-height: 56px;
}
/* A label may be twelve characters (screenShape.js DESTINATION_LABEL_MAX), more than the rail's 80px holds on one line:
   in the rail it takes a second line, hyphenated where a word must break, before an ellipsis. */
.app-nav-rail :deep(.app-nav-destination__label) {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  padding-inline: 4px;
  white-space: normal;
  hyphens: auto;
  overflow-wrap: break-word;
  text-align: center;
}
.app-nav-rail__foot {
  margin-top: auto;
}
</style>
