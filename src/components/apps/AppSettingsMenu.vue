<script setup>
import { ICON_PATHS } from "./appRuntime.js";

// An app's own Settings (D-165): the screens its navigation marks `settings: true`, behind one gear in the app's bar,
// apart from its everyday screens. The gear shows the open screen is one of them.
defineProps({
  items: { type: Array, required: true },
  current: { type: String, default: "" },
  locationOf: { type: Function, required: true }
});
</script>

<template>
  <v-menu location="bottom end" content-class="mb-popover">
    <template #activator="{ props: activator }">
      <v-btn
        v-bind="activator"
        icon="$settings"
        :variant="items.some((item) => item.screen === current) ? 'tonal' : 'text'"
        size="small"
        aria-label="Settings"
        data-testid="app-settings"
      />
    </template>
    <v-list density="compact" nav aria-label="Settings">
      <v-list-item
        v-for="item in items"
        :key="item.screen"
        :to="locationOf(item.screen)"
        replace
        exact
        :active="item.screen === current"
        :prepend-icon="ICON_PATHS[item.icon]"
        :title="item.label"
        class="app-settings-menu__item mb-text-13"
      />
    </v-list>
  </v-menu>
</template>

<style scoped>
/* A menu item, not a link: the site's link colour is unlayered, so it would win over Vuetify's own. */
.app-settings-menu__item:not(.v-list-item--active) {
  color: rgb(var(--v-theme-on-surface));
}
</style>
