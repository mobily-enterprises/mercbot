<script setup>
import AppEmpty from "./AppEmpty.vue";
import { ICON_PATHS } from "./appRuntime.js";

// The app's Settings page (D-168): the platform's, at /apps/<slug>/settings, never a screen of the app's own. It lists
// the screens the navigation marks `settings: true` as Material 3's one-line list items, 56px high, each its icon, its
// label and a chevron, opening its screen as a page below this one, so its Up comes back here. One group, so no
// section title.
defineProps({
  items: { type: Array, required: true },
  locationOf: { type: Function, required: true }
});
</script>

<template>
  <v-list v-if="items.length" class="app-settings-page" aria-label="Settings" bg-color="transparent">
    <v-list-item
      v-for="item in items"
      :key="item.screen"
      :to="locationOf(item.screen)"
      :prepend-icon="ICON_PATHS[item.icon] || ICON_PATHS.apps"
      append-icon="$chevronRight"
      :title="item.label"
      class="app-settings-page__item"
    />
  </v-list>
  <AppEmpty v-else icon="$settings" text="This app has nothing to set up." />
</template>

<style scoped>
.app-settings-page {
  padding: 0;
}
/* A list item, not a link: the site's link colour is unlayered, so it would win over Vuetify's own. */
.app-settings-page__item {
  min-height: 56px;
  color: rgb(var(--v-theme-on-surface));
}
.app-settings-page__item :deep(.v-list-item-title) {
  font-size: 15px;
  line-height: 22px;
}
.app-settings-page__item :deep(.v-list-item__prepend > .v-icon),
.app-settings-page__item :deep(.v-list-item__append > .v-icon) {
  color: rgb(var(--v-theme-on-surface-variant));
  opacity: 1;
}
</style>
