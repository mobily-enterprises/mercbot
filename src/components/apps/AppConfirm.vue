<script setup>
import { useId } from "vue";
import { useReturnFocus } from "../mercbot/useReturnFocus.js";

// A button's question on an app's screen (its `confirm`, D-140): Material 3's basic dialog, in the app's own theme, with
// AppDialog's basic shape (D-170): at most 560px wide and never full screen, even on a phone, 16px corners, 24px in, no
// Close, the question its headline (headline-small, 22px at 400), which names it, and at its foot on the right Cancel
// then the button's own label as text buttons. The confirmation is in error when the button's steps put a record away
// (`danger`), in the primary colour otherwise. Escape or a tap outside cancels, and it gives the focus back as it
// closes. Mercbot's own screens ask in MercbotConfirmDialog, in Mercbot's look.
const open = defineModel({ type: Boolean, default: false });
defineProps({
  title: { type: String, required: true },
  confirmLabel: { type: String, required: true },
  danger: { type: Boolean, default: false }
});
const emit = defineEmits(["confirm"]);
useReturnFocus(open);
const titleId = useId();

function confirm() {
  emit("confirm");
  open.value = false;
}
</script>

<template>
  <v-dialog v-model="open" :max-width="560" class="app-confirm" :aria-labelledby="titleId">
    <v-card class="app-confirm__card">
      <h2 class="app-confirm__headline mb-text-22" :id="titleId">{{ title }}</h2>
      <div class="app-confirm__actions">
        <v-btn variant="text" @click="open = false">Cancel</v-btn>
        <v-btn variant="text" :color="danger ? 'error' : 'primary'" @click="confirm">{{ confirmLabel }}</v-btn>
      </div>
    </v-card>
  </v-dialog>
</template>

<style scoped>
/* AppDialog's basic dialog: 16px corners, 24px in, the actions 24px under the headline, at the right, 8px apart. */
.app-confirm__card {
  padding: 24px;
  border-radius: 16px;
}
.app-confirm__headline {
  margin: 0;
  font-weight: 400;
  line-height: 28px;
}
.app-confirm__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 24px;
}
</style>
