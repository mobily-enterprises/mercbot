<script setup>
// An app's page while Mercbot gets ready under it (a BotApp kept open in a frame of the home's page, `?in=panel`,
// D-185, D-202): the app's shape, as index.html's app look draws it before any script and AppFrame.vue while the app
// loads (its top bar with the close and the title, then a heading and rows), so the frame goes from one to the next with
// nothing jumping and never shows the shell's sidebar column. `label` is what a screen reader hears.
// `inFrame`: only its heading and rows, in AppFrame's main area under the frame's own bar, while the app loads there,
// so a first open shows one loading shape from the first paint to the screen (D-224).
defineProps({ label: { type: String, required: true }, inFrame: { type: Boolean, default: false } });
</script>

<template>
  <div class="app-opening" :class="{ 'app-opening--in-frame': inFrame }" role="status" aria-busy="true">
    <div v-if="!inFrame" class="app-opening__bar" aria-hidden="true"><span class="app-opening__bone app-opening__bone--close" /><span class="app-opening__bone app-opening__bone--title" /></div>
    <div class="app-opening__main" aria-hidden="true">
      <span class="app-opening__bone app-opening__bone--heading" />
      <div v-for="row in 6" :key="row" class="app-opening__row"><span v-for="cell in 4" :key="cell" class="app-opening__bone" /></div>
    </div>
    <span class="d-sr-only">{{ label }}</span>
  </div>
</template>

<style scoped>
/* index.html's app look, in the theme's own colours. */
.app-opening {
  position: fixed;
  inset: 0;
  overflow: hidden;
  background: rgb(var(--v-theme-background));
}
.app-opening--in-frame {
  position: static;
  background: none;
}
.app-opening--in-frame .app-opening__main {
  padding: 0;
}
.app-opening__bar {
  display: flex;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  height: 64px;
  padding: 8px 16px;
}
.app-opening__main {
  padding: 24px;
}
@media (max-width: 599px) {
  .app-opening__main {
    padding: 16px;
  }
}
.app-opening__bone {
  display: block;
  flex: none;
  border-radius: 6px;
  background: color-mix(in srgb, rgb(var(--v-theme-on-surface)) 12%, transparent);
}
.app-opening__bone--close {
  width: 24px;
  height: 24px;
  margin: 0 12px;
  border-radius: 50%;
}
.app-opening__bone--title {
  width: 128px;
  height: 12px;
  margin: 0 16px;
}
.app-opening__bone--heading {
  width: 248px;
  max-width: calc(100% - 32px);
  height: 24px;
  margin: 16px 16px 32px;
  border-radius: 12px;
}
.app-opening__row {
  display: grid;
  grid-auto-columns: 1fr;
  grid-auto-flow: column;
  margin: 0 8px;
  border-bottom: 2px solid color-mix(in srgb, rgb(var(--v-theme-on-surface)) 12%, transparent);
}
.app-opening__row .app-opening__bone {
  height: 12px;
  margin: 16px 8px;
}
</style>
