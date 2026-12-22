<script setup>
import FileBrowser from "../files/FileBrowser.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";

// The pocket's Home files (amazing mode, D-322; plan item 16, design C-FILE-01): the home's file browser, the one its
// Files page shows (FileBrowser.vue, opened in no chat), on the shared frame, so a card in the chat.
defineProps({
  open: { type: Boolean, required: true }
});
const emit = defineEmits(["close"]);
</script>

<template>
  <MercbotDialogFrame :open="open" title="Home files" :width="760" :frame="{ class: 'mb-home-files-card' }" @close="emit('close')">
    <FileBrowser />
  </MercbotDialogFrame>
</template>
