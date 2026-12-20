<script setup>
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import AppTile from "./AppTile.vue";
import { usePinnedApps } from "./usePinnedApps.js";
import MercbotSidebarRow from "../mercbot/MercbotSidebarRow.vue";

// The Apps entry in the sidebar (D-35): one link to the Apps area. `row` makes it the BotApp Center row under the
// sidebar's top row, a full-width row like a chat's (the person, 29 Nov: apps are a central part of Mercbot, so they
// are a named row, not an icon; the person's pinned apps are the list's own Apps section, MercbotChatList); `rail` shows
// the link and the pinned apps' pictures in the compact rail.
defineProps({
  rail: { type: Boolean, default: false },
  row: { type: Boolean, default: false }
});
const paths = usePaths();
const route = useRoute();
const router = useRouter();
const { pinned, open, press, letGo } = usePinnedApps({ appChats: () => [] });
const here = computed(() => route.path === paths.page("/apps"));
</script>

<template>
  <MercbotSidebarRow v-if="row" label="BotApp Center" name="BotApp Center" data-tour="botapp-center" :selected="here" class="mb-apps-entry__link" @click="router.push(paths.page('/apps'))">
    <v-icon icon="$gridView" size="24" />
  </MercbotSidebarRow>
  <div v-else class="mb-apps-entry" :class="{ 'mb-apps-entry--rail': rail }">
    <v-btn :to="paths.page('/apps')" variant="text" :prepend-icon="rail ? undefined : '$gridView'" :icon="rail" :block="!rail" class="mb-apps-entry__link" aria-label="BotApp Center" data-tour="botapp-center">
      <!-- In the rail its icon is its content: an icon button's words, even none, take the place of its icon prop. -->
      <v-icon v-if="rail" icon="$gridView" />
      <template v-else>BotApp Center</template>
    </v-btn>
    <v-btn
      v-for="app in pinned"
      :key="app.id"
      :active="app.selected"
      variant="text"
      :block="!rail"
      :icon="rail"
      class="mb-apps-entry__app"
      :aria-label="app.name"
      :data-tour="`app-${app.slug}`"
      @pointerdown="press(app, $event)"
      @pointercancel="letGo(app)"
      @click="open(app)"
    >
      <AppTile :icon="app.icon" :color="app.color" :picture="app.picture" :size="22" />
      <span v-if="!rail" class="ml-3 text-truncate">{{ app.name }}</span>
    </v-btn>
  </div>
</template>

<style scoped>
.mb-apps-entry {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 8px;
}
.mb-apps-entry--rail {
  align-items: center;
}
.mb-apps-entry__link,
.mb-apps-entry__app {
  justify-content: flex-start;
  text-transform: none;
  letter-spacing: normal;
}
</style>
