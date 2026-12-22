<script setup>
import { computed, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { addAccountStep } from "./appsCatalogue.js";
import { signInInThisTab } from "./signInReturn.js";
import MercbotConnectShared from "./MercbotConnectShared.vue";
import MercbotPill from "./MercbotPill.vue";

// The Add account step (D-110), the same on an app's page in Connect apps and from a bot's connect card: a label, which
// may stay empty (the account is then shown by its address), that everyone in the home and their bots will use it and a
// private account belongs in a home of the person's own (D-111, MercbotConnectShared), what happens next, and the button
// that does it, never disabled for want of a label. An app each person reaches at their own address (D-265: a Vibe64
// workspace) asks for it first, as plugin.json's "mcp": { "address" } names it. The step is a form named Add account, as
// the button that opens it says, so a screen reader finds it among the page's parts.
const props = defineProps({
  plugin: { type: Object, required: true },
  homeName: { type: String, default: "this home" },
  busy: { type: Boolean, default: false },
  // Why the server refused the last Add (an address that isn't the app's, D-265), said in the step, or "": the fields
  // keep what was typed, to put right and Add again.
  problem: { type: String, default: "" },
  // Its way out's words: Cancel, or Not now in a bot's connect card, where it turns the card down (MercbotConnectLine.vue).
  cancelLabel: { type: String, default: "Cancel" }
});
const emit = defineEmits(["add", "cancel"]);

const step = computed(() => addAccountStep(props.plugin, signInInThisTab()));
const label = ref("");
const address = ref("");
const asksAddress = computed(() => props.plugin.mcp?.address || null);
const addressNeeded = (value) => Boolean(String(value || "").trim()) || `Give ${asksAddress.value?.label.replace(/^Your /u, "your ") || "its address"}.`;
// What a press without the address says in its field (its rule speaks only once something was typed), until it's typed.
const missing = ref("");
watch(address, () => {
  missing.value = "";
});

function submit() {
  if (props.busy) return;
  const needed = asksAddress.value ? addressNeeded(address.value) : true;
  missing.value = needed === true ? "" : needed;
  if (missing.value) return;
  emit("add", { label: label.value.trim(), ...(asksAddress.value ? { address: address.value.trim() } : {}) });
}
</script>

<template>
  <form class="mb-add-account" aria-label="Add account" @submit.prevent="submit">
    <v-text-field
      v-if="asksAddress"
      v-model="address"
      :label="asksAddress.label"
      class="mb-add-account__input"
      :placeholder="asksAddress.example || ''"
      :rules="[addressNeeded]"
      :error-messages="missing"
      type="url"
      inputmode="url"
      autocomplete="url"
      autocapitalize="off"
      spellcheck="false"
      maxlength="300"
      autofocus
      persistent-placeholder
      variant="outlined" density="comfortable"
      @keydown.esc.stop.prevent="emit('cancel')"
    />
    <v-text-field
      v-model="label"
      label="Label for the new account (optional)"
      class="mb-add-account__input"
      placeholder="e.g. Work"
      maxlength="80"
      :autofocus="!asksAddress"
      persistent-placeholder
      variant="outlined" density="comfortable" hide-details="auto"
      @keydown.esc.stop.prevent="emit('cancel')"
    />
    <p v-if="problem" class="mb-add-account__problem" role="alert">{{ problem }}</p>
    <MercbotConnectShared :plugin="plugin" :home-name="homeName" />
    <p class="mb-add-account__note">{{ step.note }}</p>
    <div class="mb-add-account__actions">
      <MercbotPill @click="emit('cancel')">{{ cancelLabel }}</MercbotPill>
      <MercbotPill v-pending="busy" type="submit" tone="dark">{{ step.submit }}</MercbotPill>
    </div>
  </form>
</template>

<style scoped>
.mb-add-account {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  text-align: left;
}

.mb-add-account__input {
  flex: none;
}

.mb-add-account__problem {
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-error));
}

.mb-add-account__note {
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-add-account__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
</style>
