<script setup>
import { ref } from "vue";
import AppTile from "./AppTile.vue";

// What the app's bar says after its leading control (D-167): on the app's main screens, the app itself (its logo or
// tile, and its name) after its close; below them, the screen's title after the shell's Up, so the bar says where you
// are. Either is Material 3's small top app bar title, title-large: 22px/28px at 400 (D-168), and the page's one h1
// (JSKIT's Material 3 guide: the bar's title is the page's only h1). On a phone the app's mark gives its room to the
// name (`mark` false). A logo that couldn't load (`logoFailed`) gives way to the app's tile.
defineProps({
  app: { type: Object, required: true },
  mark: { type: Boolean, default: true },
  logo: { type: String, default: "" },
  title: { type: String, default: "" }
});
const failed = ref(false);
const logoFailed = () => (failed.value = true);
</script>

<template>
  <h1 v-if="title" class="app-bar-heading__title mb-text-22" data-testid="app-screen-title">{{ title }}</h1>
  <template v-else>
    <v-img v-if="mark && logo && !failed" :src="logo" alt="" width="28" height="28" max-width="28" contain @error="logoFailed" />
    <AppTile v-else-if="mark" :icon="app.icon" :color="app.color" :picture="app.picture" :size="28" />
    <h1 class="app-bar-heading__name mb-text-22">{{ app.name }}</h1>
  </template>
</template>

<style scoped>
.app-bar-heading__title,
.app-bar-heading__name {
  flex: 0 1 auto;
  font-weight: 400;
  line-height: 28px;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
