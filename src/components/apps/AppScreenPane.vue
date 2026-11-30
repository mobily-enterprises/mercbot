<script setup>
import { provide, toRef } from "vue";
import AppNode from "./AppNode.vue";
import { APP_LAYER_KEY, APP_SCREEN_KEY } from "./screenKeys.js";
import { APP_PANE_KEY, opensShown } from "./appPanes.js";

// The list pane of list-detail (D-170): the screen a detail was opened from, drawn beside it through a screen runtime of
// its own, so its parts read, tap and open dialogs as on its own page. Its FAB floats at the pane's foot (`layer`), and
// its lists know which item is the one shown beside them (`shown`). Keyed by its runtime, it starts afresh with a new one.
const props = defineProps({
  /** @type {import("vue").PropType<import("../../types.js").ScreenRuntime>} */
  runtime: { type: Object, required: true },
  // The parts to draw, each with its place in the stored screen.
  parts: { type: Array, required: true },
  // Where its floating parts sit, outside the app's area (D-168).
  layer: { type: Object, default: null },
  // The detail on show beside it: { screen, params }.
  shown: { type: Object, default: null }
});

provide(APP_SCREEN_KEY, props.runtime);
provide(APP_LAYER_KEY, toRef(props, "layer"));
provide(APP_PANE_KEY, { selected: (node, record) => opensShown(node, record, props.runtime, props.shown) });
</script>

<template>
  <AppNode v-for="part in parts" :key="part.path" :node="part.node" :path="part.path" />
</template>
