<script setup>
import { onBeforeUnmount, ref, watch } from "vue";
import AppTile from "../apps/AppTile.vue";
import { frameKey, useAppFrames } from "../apps/useAppFrames.js";
import MercbotTooltip from "./MercbotTooltip.vue";
import { movedEnough } from "./appDrag.js";
import { emitResizeDrag, emitResizeKey } from "./pointerDrag.js";

// The app a computer keeps beside the chats (D-202): one at a time, dragged here from the bar at the foot of the page.
// Its header names it and puts it back in the bar, by its Back to the bar button or by dragging the header down onto
// the bar; the app's own close button closes it. Resizable from its left edge, by dragging it or, focused, with the
// left and right arrows; its frame stays loaded where it is.
const props = defineProps({
  // The app beside the chats (useOpenApps): { slug, name, icon, color, picture, path }.
  app: { type: Object, required: true },
  // The home's own page address, `/w/<home>`, that every app's path is inside.
  homeBase: { type: String, required: true },
  width: { type: Number, required: true }
});
const emit = defineEmits(["close", "back", "told", "resize", "go", "dragging"]);

const frameProps = {
  get apps() {
    return [props.app];
  },
  get live() {
    return [props.app.slug];
  },
  get homeBase() {
    return props.homeBase;
  }
};
const { sources, framed, keepFrame } = useAppFrames(frameProps, { emit });

// Dragging the header back down: the bar says it takes it, and letting go over the bar puts the app back there.
const dragging = ref(false);
let pressed = null;
function press(event) {
  if (event.button !== 0 || event.target.closest("button")) return;
  pressed = { x: event.clientX, y: event.clientY };
  event.currentTarget.setPointerCapture(event.pointerId);
}
function move(event) {
  if (!pressed || dragging.value || !movedEnough(pressed, event)) return;
  dragging.value = true;
  emit("dragging", true);
}
function release(event) {
  const was = dragging.value;
  pressed = null;
  dragging.value = false;
  if (!was) return;
  emit("dragging", false);
  const over = document.elementFromPoint(event.clientX, event.clientY);
  if (over && over.closest("[data-app-bar]")) emit("back");
}
function cancel() {
  if (dragging.value) emit("dragging", false);
  pressed = null;
  dragging.value = false;
}
// Escape drops the drag: the app stays beside the chats.
const escapeDrag = (event) => event.key === "Escape" && cancel();
watch(dragging, (on) => {
  if (on) window.addEventListener("keydown", escapeDrag);
  else window.removeEventListener("keydown", escapeDrag);
});
onBeforeUnmount(() => window.removeEventListener("keydown", escapeDrag));
</script>

<template>
  <aside class="mb-dock" :style="{ width: `${width}px` }" :aria-label="`${app.name}, beside the chats`">
    <div
      class="mb-dock__head"
      :class="{ 'mb-dock__head--dragging': dragging }"
      data-testid="beside-head"
      @pointerdown="press"
      @pointermove="move"
      @pointerup="release"
      @pointercancel="cancel"
    >
      <AppTile :icon="app.icon || 'apps'" :color="app.color || 'secondary'" :picture="app.picture || null" :size="20" />
      <span class="mb-dock__name">{{ app.name }}</span>
      <MercbotTooltip text="Back to the bar">
        <template #default="{ props: tip }">
          <v-btn v-bind="tip" icon="$minimize" variant="text" size="small" aria-label="Back to the bar" data-testid="beside-back" @click="emit('back')" />
        </template>
      </MercbotTooltip>
    </div>
    <div class="mb-dock__body">
      <iframe
        v-for="each in framed"
        :key="frameKey(each)"
        :ref="keepFrame(each.slug)"
        :src="sources[each.slug]"
        :title="each.name"
        class="mb-dock__frame"
        allow="clipboard-read; clipboard-write; fullscreen"
        :data-testid="`dock-frame-${each.slug}`"
        :data-tour="`app-frame-${each.slug}`"
      />
    </div>
    <div
      class="mb-dock__resize"
      role="separator"
      aria-orientation="vertical"
      :aria-label="`Resize ${app.name}`"
      tabindex="0"
      :aria-valuenow="width"
      @pointerdown.prevent="emitResizeDrag($event, emit)"
      @keydown="emitResizeKey($event, emit)"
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

/* The header is the handle that drags the app back down to the bar. */
.mb-dock__head {
  display: flex;
  flex: none;
  gap: 8px;
  align-items: center;
  height: 40px;
  padding: 0 4px 0 12px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.mb-dock__head--dragging {
  cursor: grabbing;
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-dock__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 15px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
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

.mb-dock__resize:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
</style>
