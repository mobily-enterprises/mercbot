<script setup>
import { computed } from "vue";
import { HOME_SLUG_MAX, homeAddressOf, toHomeSlug } from "./homeAddress.js";

// A new home's address field (D-295), in the first home's screen and New home: what the person types, the full address
// it makes as they type (in the form JSKIT keeps), a problem said in place, and, in bold on the warning role's container
// with its icon, that the address is for good.
const typed = defineModel({ type: String, default: "" });
defineProps({
  id: { type: String, required: true },
  problem: { type: String, default: "" },
  readonly: { type: Boolean, default: false },
  autofocus: { type: Boolean, default: false }
});
const slug = computed(() => toHomeSlug(typed.value));
const where = computed(() => (slug.value ? `Your home will be at ${homeAddressOf(slug.value)}` : "Use lowercase letters, numbers and hyphens."));
</script>

<template>
  <div class="mb-home-address">
    <v-text-field
      :id="id"
      v-model="typed"
      label="Address"
      :readonly="readonly"
      :autofocus="autofocus"
      :maxlength="HOME_SLUG_MAX * 2"
      :hint="where"
      persistent-hint
      :error-messages="problem"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      variant="outlined" density="comfortable"
    />
    <p class="mb-home-address__warning">
      <v-icon icon="$warning" size="16" aria-hidden="true" />
      <strong>This address can't be changed later.</strong>
    </p>
  </div>
</template>

<style scoped>
.mb-home-address {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mb-home-address__warning {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 6px 12px;
  border-radius: 8px;
  background: rgb(var(--v-theme-warning-container));
  color: rgb(var(--v-theme-on-warning-container));
  font-size: 13px;
  line-height: 18px;
}

.mb-home-address__warning strong {
  font-weight: 600;
}
</style>
