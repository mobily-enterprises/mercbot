<script setup>
import MercbotDialogFrame from "./MercbotDialogFrame.vue";

// A centred confirmation for something that can't be undone, or (danger false) a change to agree to first, in Mercbot's
// dialog frame (docs/ui-style.md, section 6): its question heads and names it, the confirmation the last pill at its
// foot, `danger` for what can't be undone and `dark` otherwise. The frame gives the focus back as it closes.
const open = defineModel({ type: Boolean, default: false });
defineProps({
  title: { type: String, required: true },
  text: { type: String, default: "" },
  confirmLabel: { type: String, default: "Delete" },
  danger: { type: Boolean, default: true },
  // Group dialogs dim the page to about half black.
  dim: { type: Boolean, default: false }
});
const emit = defineEmits(["confirm"]);

function confirm() {
  emit("confirm");
  open.value = false;
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="title" :frame="{ class: 'mb-confirm' }" scrim="scrim" :opacity="dim ? 0.5 : 0.06" @close="open = false">
    <p v-if="text" class="mb-confirm__text">{{ text }}</p>
    <template #actions>
      <button type="button" class="mb-set-pill" @click="open = false">Cancel</button>
      <button type="button" class="mb-set-pill" :class="danger ? 'mb-set-pill--danger' : 'mb-set-pill--dark'" @click="confirm">{{ confirmLabel }}</button>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-confirm__text {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
