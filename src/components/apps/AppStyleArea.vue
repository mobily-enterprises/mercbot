<script setup>
import { computed } from "vue";
import { useAppStyle } from "./useAppStyle.js";

// An app's or a view's own area (D-35, D-55), where its own CSS applies (owner, 2026-10-30): the element the server's
// scoping names (`data-app-style`, appStyle.js), with that CSS in the page while it shows (useAppStyle). The server
// also puts `contain: paint` on the area, but the area is the CSS's own `:root`: a rule of its own about it comes after
// that one and takes it down, or moves the area itself over Mercbot's bar, its navigation and the chats around it. So
// the area sits inside a fence its CSS can't select, as every selector starts at the area: an element around it that
// paints only inside its own box and holds a fixed part to it (`contain: paint`), and stacks only inside itself
// (`isolation: isolate`). An area with no CSS of its own is as it was, unfenced. `grow` makes the fence a flex item that
// fills its column, as the app frame's area is. Everything else given (its class, data attributes) goes to the area.
defineOptions({ inheritAttrs: false });
const props = defineProps({
  // The app's or view's id, which its CSS is scoped to; "" for a part with no area of its own.
  area: { type: String, default: "" },
  // Its CSS as the server scoped it; "" when it has none.
  css: { type: String, default: "" },
  grow: { type: Boolean, default: false }
});
useAppStyle(computed(() => props.css));
const FENCE = Object.freeze({ contain: "paint", isolation: "isolate" });
</script>

<template>
  <div class="app-style-fence" :class="{ 'app-style-fence--grow': grow }" :style="css ? FENCE : undefined">
    <div v-bind="$attrs" :data-app-style="area || undefined">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.app-style-fence--grow {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}
</style>
