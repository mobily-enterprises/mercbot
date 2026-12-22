<script setup>
import { computed, nextTick, onMounted, ref } from "vue";
import { countryChoices, currencyChoices, currencyOf } from "@local/account/shared/countries";
import { currentLanguage } from "./shellPreferences.js";

// "Where are you?": the person's country, searchable and named in their language, and beneath it their currency, every
// one the browser knows with the country's own first. The start page (MercbotFirstHome.vue) and the ask before a home
// opens (MercbotCountryAsk.vue) both hold it, check it and save it (countryStep.js). Choosing a country moves the
// currency to that country's own while it `follows` and the person hasn't chosen a currency themselves. The country takes
// the keyboard as the step shows (Vuetify's autofocus left it with the start page's Next), and in either field what's
// typed is taken with Enter, its first match, as the app's other lists of countries take it.
const country = defineModel("country", { type: String, default: "" });
const currency = defineModel("currency", { type: String, default: "" });
const props = defineProps({
  id: { type: String, required: true },
  problem: { type: String, default: "" },
  follows: { type: Boolean, default: true }
});

const language = currentLanguage();
const countries = countryChoices(language);
const currencies = computed(() => currencyChoices(language, country.value));
const currencyChosen = ref(false);

const countryField = ref(null);
onMounted(() => nextTick(() => countryField.value?.focus()));

function chooseCountry(code) {
  country.value = code || "";
  if (props.follows && !currencyChosen.value && currencyOf(code)) currency.value = currencyOf(code);
}
function chooseCurrency(code) {
  if (!code) return;
  currency.value = code;
  currencyChosen.value = true;
}
</script>

<template>
  <div class="mb-country-step">
    <!-- readable-check: allow selection-field - data: the world's countries (countries.js), a fixed list the browser names -->
    <v-autocomplete
      :id="id"
      ref="countryField"
      :model-value="country || null"
      :items="countries"
      label="Country"
      :error-messages="problem"
      autocomplete="off"
      auto-select-first
      variant="outlined" density="comfortable"
      @update:model-value="chooseCountry"
    />
    <!-- readable-check: allow selection-field - data: the currencies the browser knows (Intl), a fixed list -->
    <v-autocomplete
      :id="`${id}-currency`"
      :model-value="currency || null"
      :items="currencies"
      label="Your currency"
      auto-select-first
      hint="You can change it any time in Your account."
      persistent-hint
      autocomplete="off"
      variant="outlined" density="comfortable"
      @update:model-value="chooseCurrency"
    />
  </div>
</template>

<style scoped>
.mb-country-step {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
</style>
