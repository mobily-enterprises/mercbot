<script setup>
import { computed } from "vue";

// A picture in an app's screen that couldn't load (its file gone, unreadable, or the network down): in its place, at its
// size so nothing moves, a quiet tile with the picture icon and, where there is room, words saying so, as a chat's
// picture tiles do (MercbotTimeline). It is named for a screen reader as the picture it stands for ("Picture that
// couldn't load: fern.jpg"), never an empty box.
const props = defineProps({
  // What couldn't load, as its picture's text alternative named it (a file's name), or "".
  name: { type: String, default: "" },
  // Its box's width and height, in px: the picture's own.
  size: { type: Number, required: true },
  // The box's corners, as the picture's `rounded` were.
  rounded: { type: String, default: "sm" },
  // What it is, for its name: "Picture", "Logo".
  kind: { type: String, default: "Picture" }
});
// Words fit a box of 120px or more; a thumbnail shows the icon alone.
const words = computed(() => props.size >= 120);
</script>

<template>
  <div
    class="app-picture-failed bg-surface-container-low"
    :class="`rounded-${rounded}`"
    role="img"
    :aria-label="name ? `${kind} that couldn't load: ${name}` : `${kind} that couldn't load`"
    :style="{ width: `${size}px`, height: `${size}px` }"
  >
    <v-icon icon="$image" :size="size >= 48 ? 24 : 20" aria-hidden="true" />
    <span v-if="words" class="app-picture-failed__words">This {{ kind.toLowerCase() }} couldn't load.</span>
  </div>
</template>

<style scoped>
/* The picture's box, kept: its icon (and words) centred in on-surface-variant, as a picture that hasn't any is. */
.app-picture-failed {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 4px;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: center;
}
.app-picture-failed__words {
  font-size: 13px;
  line-height: 18px;
}
</style>
