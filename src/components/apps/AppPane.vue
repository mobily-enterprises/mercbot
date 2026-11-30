<script setup>
// A pane beside an app's screen (D-170, Material 3's canonical layouts): list-detail's list pane (`side="list"`, at the
// screen's start) or the supporting pane (`side="supporting"`, at its end), each its own column set apart by a 1px
// outline-variant border (docs/ui-style.md, section 1), 24px in, staying in view under the app's bar and scrolling on
// its own as the screen beside it scrolls.
defineProps({
  side: { type: String, required: true },
  width: { type: Number, required: true },
  label: { type: String, required: true }
});
</script>

<template>
  <component :is="side === 'list' ? 'section' : 'aside'" class="app-pane" :class="`app-pane--${side}`" :style="{ flexBasis: `${width}px`, width: `${width}px` }" :aria-label="label">
    <slot />
  </component>
</template>

<style scoped>
.app-pane {
  position: sticky;
  top: var(--app-bar-height, 64px);
  align-self: flex-start;
  flex-shrink: 0;
  box-sizing: border-box;
  max-height: calc(100dvh - var(--app-bar-height, 64px));
  overflow-y: auto;
  padding: 24px;
}
.app-pane--list {
  border-inline-end: 1px solid rgb(var(--v-theme-outline-variant));
}
.app-pane--supporting {
  border-inline-start: 1px solid rgb(var(--v-theme-outline-variant));
}
</style>
