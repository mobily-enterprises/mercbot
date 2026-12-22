<script setup>
import { inject } from "vue";
import { NO_OPEN_TARGET, OPEN_TARGET_KEY } from "./openTarget.js";

// The Open chip on Mercbot's line when he took the person somewhere or opened a card for them (go_to, show_card; plan
// items 19 and 37), shown to that person alone (openTarget.js openChipOf): pressed, it opens the place or the card again,
// the shell's own way (openTarget.js), in either mode. A public room they aren't in says Go in: going in joins it.
const props = defineProps({
  open: { type: Object, required: true }
});
/** @type {import("./openTarget.js").OpenTargetHost} */
const host = inject(OPEN_TARGET_KEY, NO_OPEN_TARGET);
const press = () => host.open(props.open);
</script>

<template>
  <button type="button" class="mb-timeline__event-link mb-timeline__event-open" @click="press">{{ open.label || "Open" }}</button>
</template>
