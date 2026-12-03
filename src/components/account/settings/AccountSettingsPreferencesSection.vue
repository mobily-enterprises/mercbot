<script setup>
import { computed } from "vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";

// The preferences Settings doesn't have. The theme and the accent colour are Settings → General → Appearance's, so they
// aren't here twice (UX pass, SR-Q1); the form keeps the theme it read, so saving here never changes it. JSKIT heads the
// section, so it has no title of its own; Save is the form's dark pill (docs/ui-style.md, section 6).

const props = defineProps({
  runtime: {
    type: Object,
    required: true
  }
});

const preferences = props.runtime.preferences;
const busy = computed(() => preferences.isSaving.value || preferences.isRefreshing.value);
</script>

<template>
  <v-sheet rounded="lg" color="surface-container-low">
    <div class="pa-4">
      <v-form @submit.prevent="preferences.submit" novalidate>
        <v-row>
          <v-col cols="12" md="4">
            <!-- readable-check: allow selection-field - data: the account settings runtime holds these as fixed lists, so nothing loads -->
            <v-select
              v-model="preferences.form.locale"
              label="Language / locale"
              :items="preferences.options.locale"
              item-title="title"
              item-value="value"
              variant="outlined"
              density="comfortable"
              :disabled="busy"
              :error-messages="preferences.fieldErrors.locale"
            />
          </v-col>

          <v-col cols="12" md="4">
            <!-- readable-check: allow selection-field - data: the account settings runtime holds these as fixed lists, so nothing loads -->
            <v-select
              v-model="preferences.form.timeZone"
              label="Time zone"
              :items="preferences.options.timeZone"
              variant="outlined"
              density="comfortable"
              :disabled="busy"
              :error-messages="preferences.fieldErrors.timeZone"
            />
          </v-col>

          <v-col cols="12" md="4">
            <!-- readable-check: allow selection-field - data: the account settings runtime holds these as fixed lists, so nothing loads -->
            <v-select
              v-model="preferences.form.dateFormat"
              label="Date format"
              :items="preferences.options.dateFormat"
              item-title="title"
              item-value="value"
              variant="outlined"
              density="comfortable"
              :disabled="busy"
              :error-messages="preferences.fieldErrors.dateFormat"
            />
          </v-col>

          <v-col cols="12" md="4">
            <!-- readable-check: allow selection-field - data: the account settings runtime holds these as fixed lists, so nothing loads -->
            <v-select
              v-model="preferences.form.numberFormat"
              label="Number format"
              :items="preferences.options.numberFormat"
              item-title="title"
              item-value="value"
              variant="outlined"
              density="comfortable"
              :disabled="busy"
              :error-messages="preferences.fieldErrors.numberFormat"
            />
          </v-col>

          <v-col cols="12" md="4">
            <!-- readable-check: allow selection-field - data: the account settings runtime holds these as fixed lists, so nothing loads -->
            <v-select
              v-model="preferences.form.currencyCode"
              label="Currency"
              :items="preferences.options.currency"
              variant="outlined"
              density="comfortable"
              :disabled="busy"
              :error-messages="preferences.fieldErrors.currencyCode"
            />
          </v-col>

          <v-col cols="12" md="3">
            <!-- readable-check: allow selection-field - data: the account settings runtime holds these as fixed lists, so nothing loads -->
            <v-select
              v-model.number="preferences.form.avatarSize"
              label="Avatar size"
              :items="preferences.options.avatarSize"
              variant="outlined"
              density="comfortable"
              :disabled="busy"
              :error-messages="preferences.fieldErrors.avatarSize"
            />
          </v-col>
        </v-row>

        <MercbotPill type="submit" tone="dark" :disabled="busy">
          {{ preferences.isSaving.value ? "Saving preferences…" : "Save preferences" }}
        </MercbotPill>
      </v-form>
    </div>
  </v-sheet>
</template>
