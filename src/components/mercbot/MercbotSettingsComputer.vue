<script setup>
import { ref } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotPill from "./MercbotPill.vue";
import { accountApi } from "./accountApi.js";
import { resetComputersLine } from "./chatView.js";

// Settings → Computer: your chats' computers, one per chat (D-197). The browser is kept current
// for you, so they're always up to date; Reset, after asking, closes the browser of each chat only
// you are in and clears what it had saved, such as sign-ins. It is sent once: Reset is pending (v-pending) until the
// answer.
const emit = defineEmits(["failure", "notify"]);
const confirming = ref(false);
const resetting = ref(false);

async function reset() {
  if (resetting.value) return;
  resetting.value = true;
  try {
    const { reset: count } = await accountApi.resetComputers();
    emit("notify", resetComputersLine(count));
  } catch (error) {
    emit("failure", error);
  } finally {
    resetting.value = false;
  }
}
</script>

<template>
  <section>
    <p class="mb-set-group">Your chats' computers</p>
    <div class="mb-set-card">
      <div class="mb-set-row mb-computer__row">
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">Update</span>
          <span class="mb-set-row__description">Each chat has one computer. Their browsers are kept up to date for you, all at once. Updating keeps their saved sign-ins.</span>
          <span class="mb-computer__status"><v-icon icon="$checkCircle" size="14" /> Up to date</span>
        </span>
      </div>
      <div class="mb-set-row">
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">Reset</span>
          <span class="mb-set-row__description">Starts afresh the computers of the chats only you are in. Open pages close, and saved sign-ins and website data are cleared. A chat with other people in it keeps its computer, as it's theirs too.</span>
        </span>
        <MercbotPill v-pending="resetting" tone="danger" @click="confirming = true">
          {{ resetting ? "Resetting…" : "Reset" }}
        </MercbotPill>
      </div>
    </div>
    <MercbotConfirmDialog
      v-model="confirming"
      title="Reset the computers in your own chats?"
      text="In each chat only you are in, the computer's browser closes and its saved sign-ins and website data are cleared. Your chats, routines and skills stay."
      confirm-label="Reset"
      dim
      @confirm="reset"
    />
  </section>
</template>

<style scoped>
.mb-computer__row {
  align-items: flex-start;
  padding-top: 12px;
  padding-bottom: 12px;
}

.mb-computer__status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  margin-top: 10px;
  padding: 4px 10px;
  border-radius: 8px;
  background: rgb(var(--v-theme-secondary-container));
  font-size: 13px;
  color: rgb(var(--v-theme-on-secondary-container));
}
</style>
