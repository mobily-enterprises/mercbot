<script setup>
import { computed } from "vue";
import MercbotMenu from "@/components/mercbot/MercbotMenu.vue";

// The overflow menu of an app's top app bar (D-168, D-170), the bar's one ⋮: Material 3's menu, 48dp items and a menu of
// menu items to a screen reader. Its entries come in groups (the screen's own actions, then the platform's: the app's
// Settings page, then Ask Builder, Point and ask and App details), a divider only between two groups that both have
// entries. An entry: { key, title, icon?, to?, active?, destructive?, disabled?, testid?, select? }; a destructive one
// is in `error`; one with `to` is a link (Settings, opening as a page below the screen, so its Up comes back); a disabled
// one says so and the keys still reach it (docs/ui-style.md, "Menus"). An entry's `select` is given the menu's `opener`
// (MercbotMenu.vue), for one that asks first to put the focus back on the ⋮ before its question opens.
const props = defineProps({
  groups: { type: Array, default: () => [] },
  testid: { type: String, default: "app-more" }
});
const shown = computed(() => props.groups.filter((group) => Array.isArray(group) && group.length));
</script>

<template>
  <MercbotMenu v-if="shown.length" location="bottom end">
    <template #activator="{ props: activator }">
      <v-btn v-bind="activator" icon="$moreVert" variant="text" aria-label="More" :data-testid="testid" />
    </template>
    <template #default="{ menu, opener }">
      <v-list v-bind="menu">
        <template v-for="(group, index) in shown" :key="index">
          <v-divider v-if="index > 0" class="my-2" role="separator" />
          <template v-for="entry in group" :key="entry.key">
            <!-- A page (Settings) is a link; every other entry runs its own `select`. -->
            <v-list-item
              v-if="entry.to"
              role="menuitem"
              :to="entry.to"
              :prepend-icon="entry.icon"
              :title="entry.title"
              :active="entry.active === true"
              class="app-more-menu__item app-more-menu__link"
              :data-testid="entry.testid"
            />
            <v-list-item
              v-else
              role="menuitem"
              :prepend-icon="entry.icon"
              :title="entry.title"
              :active="entry.active === true"
              :disabled="entry.disabled === true"
              :aria-disabled="entry.disabled === true ? 'true' : undefined"
              :tabindex="entry.disabled === true ? -1 : undefined"
              :base-color="entry.destructive ? 'error' : undefined"
              class="app-more-menu__item"
              :class="{ 'app-bar-actions__item--destructive': entry.destructive }"
              :data-testid="entry.testid"
              @click="entry.select({ opener })"
            />
          </template>
        </template>
      </v-list>
    </template>
  </MercbotMenu>
</template>

<style scoped>
.app-more-menu__item {
  min-height: 48px;
}
/* A menu item, not a link: the site's link colour is unlayered, so it would win over Vuetify's own; the open one keeps
   the active look. */
.app-more-menu__link:not(.v-list-item--active) {
  color: rgb(var(--v-theme-on-surface));
}
</style>
