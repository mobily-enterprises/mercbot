<script setup>
// A status chip on a card, a tile or a board's card (D-334), drawn as a list row's is: a tonal chip, its icon by its
// tone or its value's own look, its words always shown so colour is never the only cue (appColours.js rowChip).
defineProps({
  chip: { type: Object, required: true },
  size: { type: String, default: "default" }
});
</script>

<template>
  <v-chip
    :size="size"
    :variant="chip.look.variant"
    :style="chip.look.style"
    :color="chip.look.color"
    :prepend-icon="chip.look.icon"
    class="app-status-chip"
  >
    {{ chip.text }}
  </v-chip>
</template>

<style scoped>
/* It sits on its own line under the words, never stretched to their width. */
.app-status-chip {
  align-self: flex-start;
  max-width: 100%;
}
</style>
