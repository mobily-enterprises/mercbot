<script setup>
import { computed, onMounted, ref } from "vue";
import { countryChoices, currencyChoices } from "@local/account/shared/countries";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import { saidByServer } from "@/components/mercbot/accountApi.js";
import { keepCountry, readCountry } from "@/components/mercbot/countryStep.js";
import { currentLanguage } from "@/components/mercbot/shellPreferences.js";

// The preferences Settings doesn't have. The theme and the accent colour are Settings → General → Appearance's, so they
// aren't here twice (UX pass, SR-Q1); the form keeps the theme it read, so saving here never changes it. JSKIT heads the
// section, so it has no title of its own; Save is the form's dark pill (docs/ui-style.md, section 6). The person's
// country sits beside the currency: read once for the page (countryStep.js) and saved, when changed, before the rest; the
// currency offers every one the browser knows, the country's own first, instead of JSKIT's five.

const props = defineProps({
  runtime: {
    type: Object,
    required: true
  }
});

const preferences = props.runtime.preferences;
const busy = computed(() => preferences.isSaving.value || preferences.isRefreshing.value);

const language = currentLanguage();
const countries = countryChoices(language);
const country = ref("");
// The country as the server has it, so only a change is saved.
const countrySaved = ref("");
const countryProblem = ref("");
const countryLoading = ref(true);
const currencies = computed(() => currencyChoices(language, country.value));

async function readOwnCountry() {
  countryLoading.value = true;
  try {
    countrySaved.value = (await readCountry()) || "";
    country.value = countrySaved.value;
  } catch (error) {
    countryProblem.value = saidByServer(error, "Your country didn't load.");
  } finally {
    countryLoading.value = false;
  }
}

function chooseCountry(code) {
  country.value = code || "";
  countryProblem.value = "";
}

// The form saves in place: its submit's default, which VForm otherwise carries out once the fields are valid (the
// browser posting the page), is prevented here. A .prevent modifier does the same in the browser, but Vue's
// server-side compile, which the client tests render the section with, drops the modifiers of a component's listener
// in the section's own template, so the tests couldn't see it.
async function save(event) {
  event.preventDefault();
  if (country.value && country.value !== countrySaved.value) {
    try {
      await keepCountry(country.value);
      countrySaved.value = country.value;
    } catch (error) {
      countryProblem.value = saidByServer(error, "Your country wasn't saved. Try again.");
      return;
    }
  }
  preferences.submit(event);
}

onMounted(readOwnCountry);
</script>

<template>
  <v-form novalidate @submit="save">
    <v-row>
      <v-col cols="12" sm="6">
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

      <v-col cols="12" sm="6">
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

      <v-col cols="12" sm="6">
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

      <v-col cols="12" sm="6">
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

      <v-col cols="12" sm="6">
        <!-- readable-check: allow selection-field - data: the world's countries (countries.js), a fixed list the browser names -->
        <v-autocomplete
          :model-value="country || null"
          label="Country"
          :items="countries"
          autocomplete="off"
          variant="outlined"
          density="comfortable"
          :loading="countryLoading"
          :disabled="busy"
          :error-messages="countryProblem"
          @update:model-value="chooseCountry"
        />
      </v-col>

      <v-col cols="12" sm="6">
        <!-- readable-check: allow selection-field - data: the currencies the browser knows (Intl), a fixed list -->
        <v-autocomplete
          v-model="preferences.form.currencyCode"
          label="Currency"
          :items="currencies"
          autocomplete="off"
          variant="outlined"
          density="comfortable"
          :disabled="busy"
          :error-messages="preferences.fieldErrors.currencyCode"
        />
      </v-col>

      <v-col cols="12" sm="6">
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
</template>
