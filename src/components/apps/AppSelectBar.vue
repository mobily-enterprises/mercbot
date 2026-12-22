<script setup>
import { ICON_PATHS } from "./appRuntime.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";

// A list's selection bar (D-334, useSelectMany.js), Material 3's contextual bar over a list while rows are picked: Close
// ends the selection, how many are picked is said (to a screen reader too, as it changes), Select all picks every row
// shown or none, and each action is a text button in the bar's own colour, off while nothing is picked and pending while
// it runs.
defineProps({
  count: { type: Number, required: true },
  actions: { type: Array, required: true },
  allPicked: { type: Boolean, required: true },
  running: { type: Number, default: null }
});
const emit = defineEmits(["close", "all", "press"]);
</script>

<template>
  <div class="app-select-bar" role="toolbar" aria-label="Rows picked">
    <v-btn icon="$close" variant="text" size="small" aria-label="Stop selecting" @click="emit('close')" />
    <span class="app-select-bar__count mb-text-16" role="status" aria-live="polite">{{ count }} selected</span>
    <v-btn variant="text" class="app-select-bar__all" @click="emit('all')">{{ allPicked ? "Select none" : "Select all" }}</v-btn>
    <div class="app-select-bar__actions">
      <v-btn
        v-for="action in actions"
        :key="action.index"
        variant="text"
        :prepend-icon="ICON_PATHS[action.icon]"
        :disabled="count === 0"
        v-pending="running === action.index"
        @click="(event) => emit('press', action, () => event?.currentTarget ?? null)"
      >
        {{ action.label }}
      </v-btn>
    </div>
  </div>
</template>

<style scoped>
/* Over the list it acts on, held at the top while the list scrolls: the secondary container, 12px corners, the 8px
   grid between its parts; on a phone its actions wrap under the count rather than squeeze. */
.app-select-bar {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  padding: 4px 8px;
  border-radius: 12px;
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}
.app-select-bar__count {
  flex: 1 1 auto;
}
.app-select-bar__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
