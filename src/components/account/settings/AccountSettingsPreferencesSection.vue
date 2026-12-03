<script setup>
import { computed } from "vue";

// The preferences Settings doesn't have. The theme and the accent colour are Settings → General → Appearance's, so they
// aren't here twice (UX pass, SR-Q1); the form keeps the theme it read, so saving here never changes it.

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
    <header class="pa-4 pb-0">
      <h2 class="mb-0">Preferences</h2>
    </header>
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

        <v-btn
          type="submit"
          color="primary"
          size="large"
          :disabled="busy"
        >
          {{ preferences.isSaving.value ? "Saving preferences…" : "Save preferences" }}
        </v-btn>
      </v-form>
    </div>
  </v-sheet>
</template>
