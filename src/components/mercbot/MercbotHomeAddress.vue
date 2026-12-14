<script setup>
import { computed } from "vue";
import { HOME_SLUG_MAX, homeAddressStart, toHomeSlug } from "./homeAddress.js";

// A new home's web address field (D-295), in the first home's screen and New home: what the person types, the web
// address it makes as they type (in the form JSKIT keeps), on a line of its own without https:// and with the typed part
// in bold, a problem said in place, and, in bold on the warning role's container with its icon, that it is for good.
// "Web address", never "Address", which reads as a postal one. The line never wraps: on a long host the host gives way
// (an ellipsis) before the part the person typed, which the field above shows whole.
const typed = defineModel({ type: String, default: "" });
defineProps({
  id: { type: String, required: true },
  problem: { type: String, default: "" },
  readonly: { type: Boolean, default: false },
  autofocus: { type: Boolean, default: false }
});
const slug = computed(() => toHomeSlug(typed.value));
const start = homeAddressStart();
</script>

<template>
  <div class="mb-home-address">
    <v-text-field
      :id="id"
      v-model="typed"
      label="Web address"
      :readonly="readonly"
      :autofocus="autofocus"
      :maxlength="HOME_SLUG_MAX * 2"
      :hint="slug ? undefined : 'Use lowercase letters, numbers and hyphens.'"
      persistent-hint
      hide-details="auto"
      :error-messages="problem"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      variant="outlined" density="comfortable"
    />
    <p v-if="slug" class="mb-home-address__where"><span class="mb-home-address__start">{{ start }}</span><strong>{{ slug }}</strong></p>
    <p class="mb-home-address__warning">
      <v-icon icon="$warning" size="16" aria-hidden="true" />
      <strong>This web address can't be changed later.</strong>
    </p>
  </div>
</template>

<style scoped>
.mb-home-address {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mb-home-address__where {
  display: flex;
  min-width: 0;
  margin: 0;
  padding-inline: 16px;
  font-size: 13px;
  line-height: 18px;
  white-space: nowrap;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* The host gives way first; the typed part only once the host has no room left (the field above shows it whole). */
.mb-home-address__start,
.mb-home-address__where strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mb-home-address__start {
  flex-shrink: 1000;
}

.mb-home-address__where strong {
  flex-shrink: 1;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface));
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
