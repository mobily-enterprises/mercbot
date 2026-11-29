<script setup>
import AppTile from "./AppTile.vue";

// What the app's bar says after its leading control (D-167): on the app's top level, the app itself (its logo or tile,
// and its name) after its close; below it, the screen's title after the shell's Up, so the bar says where you are.
defineProps({
  app: { type: Object, required: true },
  logo: { type: String, default: "" },
  title: { type: String, default: "" }
});
</script>

<template>
  <h2 v-if="title" class="app-bar-heading__title mb-text-18 mb-text-strong" data-testid="app-screen-title">{{ title }}</h2>
  <template v-else>
    <v-img v-if="logo" :src="logo" alt="" width="28" height="28" max-width="28" contain />
    <AppTile v-else :icon="app.icon" :color="app.color" :picture="app.picture" :size="28" />
    <span class="app-bar-heading__name font-weight-medium">{{ app.name }}</span>
  </template>
</template>

<style scoped>
.app-bar-heading__title {
  flex: 0 1 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
