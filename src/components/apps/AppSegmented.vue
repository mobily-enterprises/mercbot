<script setup>
import { computed, inject } from "vue";
import { ICON_PATHS } from "./appRuntime.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A segmented button (Material 3): one of two to five options chosen on a screen ("Week", "Month"), side by side in one
// outlined group 40px high. The chosen one is filled with the secondary container and marked with a check, in place of
// its own icon. Its `value` is kept in the text screen value the part is bound to, which the screen's queries and parts
// read, as a select's is (AppSelect.vue); that value starts at one of the options, as the save check holds it, and a
// press never unchooses one. Vuetify's toggle says nothing of what is chosen, so the group is named by the part's `label`
// and each option says whether it is pressed, for a screen reader.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const stateName = computed(() => String(props.node.bind || "").split(".")[1] || "");
const chosen = computed({
  get: () => runtime.state?.[stateName.value] ?? null,
  set: (next) => {
    if (runtime.state && next !== null && next !== undefined) runtime.state[stateName.value] = String(next);
  }
});
const iconOf = (option) => (chosen.value === option.value ? "$check" : ICON_PATHS[option.icon]);
</script>

<template>
  <v-btn-toggle v-model="chosen" mandatory divided variant="outlined" rounded="pill" role="group" :aria-label="node.label" class="app-segmented">
    <v-btn
      v-for="option in node.options"
      :key="option.value"
      :value="option.value"
      :prepend-icon="iconOf(option)"
      :aria-pressed="String(chosen === option.value)"
    >
      {{ option.label }}
    </v-btn>
  </v-btn-toggle>
</template>

<style scoped>
/* Material 3's segmented button: 40px high, the outline's colour around and between its options. */
.app-segmented {
  height: 40px;
  border-color: rgb(var(--v-theme-outline));
}
.app-segmented :deep(.v-btn) {
  border-color: rgb(var(--v-theme-outline));
}
.app-segmented :deep(.v-btn--active) {
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}
/* The active button's own overlay would tint the container again. */
.app-segmented :deep(.v-btn--active > .v-btn__overlay) {
  opacity: 0;
}
</style>
