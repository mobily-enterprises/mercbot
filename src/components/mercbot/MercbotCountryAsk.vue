<script setup>
import { onMounted, ref } from "vue";
import { BRAND_ORANGE } from "@/theme/palettes.js";
import { saidByServer } from "./accountApi.js";
import { countryProblem as countryStepProblem, saveCountry, useCountryChoice } from "./countryStep.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotCountryStep from "./MercbotCountryStep.vue";
import MercbotPill from "./MercbotPill.vue";

// "Where are you?" for someone signed in without a country (someone who joined a home by invitation never saw the start
// page, MercbotFirstHome.vue): one full page a home's gate shows before the home ([workspaceSlug].vue), in Classic and
// Amazing! alike, with the start page's country and currency (MercbotCountryStep.vue) and Save, and no way past it.
// The country is pre-chosen from the browser; the currency from the country while the account's is still JSKIT's
// default (USD), else the person's own is shown and kept. Saved, it says `saved` and the home opens.
const emit = defineEmits(["saved"]);
const MERCBOT = Object.freeze({ id: "mercbot", name: "Mercbot", color: BRAND_ORANGE, shape: "mercbot" });

// The account's own currency is read as the page opens (useCountryChoice); Save waits for it, so one pressed sooner never
// saves the country's over it.
const { country, currency, follows, start } = useCountryChoice();
const countryProblem = ref("");
const problem = ref("");
const busy = ref(false);

async function save() {
  if (busy.value) return;
  busy.value = true;
  problem.value = "";
  try {
    await start();
    countryProblem.value = countryStepProblem(country.value, currency.value);
    if (countryProblem.value) return;
    await saveCountry(country.value, currency.value);
    emit("saved");
  } catch (error) {
    if (error?.status === 400) countryProblem.value = saidByServer(error, "Say which country you're in.");
    else problem.value = saidByServer(error, "Your country wasn't saved. Try again.");
  } finally {
    busy.value = false;
  }
}

onMounted(start);
</script>

<template>
  <main class="mb-country-ask">
    <form class="mb-country-ask__stage" @submit.prevent="save">
      <div class="mb-country-ask__talk">
        <MercbotAvatar class="mb-country-ask__face" :bot="MERCBOT" :size="120" :state="busy ? 'thinking' : 'happy'" />
        <div class="mb-country-ask__bubble">
          <h2 class="mb-country-ask__title">Where are you? I'll keep things local for you.</h2>
        </div>
      </div>
      <MercbotCountryStep
        id="mb-country-ask"
        v-model:country="country"
        v-model:currency="currency"
        :follows="follows"
        :problem="countryProblem"
      />
      <p v-if="problem" class="mb-country-ask__problem" role="alert">{{ problem }}</p>
      <div class="mb-country-ask__actions">
        <MercbotPill type="submit" tone="dark" class="mb-country-ask__button" :aria-disabled="busy ? 'true' : undefined">
          {{ busy ? "Saving…" : "Save" }}
        </MercbotPill>
      </div>
    </form>
  </main>
</template>

<style scoped>
.mb-country-ask {
  position: fixed;
  inset: 0;
  overflow: auto;
  background: rgb(var(--v-theme-background));
  color: rgb(var(--v-theme-on-background));
}

.mb-country-ask__stage {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: min(460px, calc(100vw - 32px));
  margin: max(24px, calc((100vh - 640px) / 2)) auto 24px;
}

/* Mercbot, big, and what it asks in a bubble beside it, as on the start page. */
.mb-country-ask__talk {
  display: flex;
  align-items: center;
  gap: 16px;
}

.mb-country-ask__face {
  flex: none;
}

.mb-country-ask__bubble {
  position: relative;
  flex: 1;
  padding: 16px 20px;
  border-radius: 24px;
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-country-ask__bubble::before {
  position: absolute;
  top: 50%;
  left: -8px;
  width: 16px;
  height: 16px;
  background: inherit;
  content: "";
  transform: translateY(-50%) rotate(45deg);
}

.mb-country-ask__title {
  margin: 0;
  font-size: 24px;
  font-weight: 400;
  line-height: 30px;
}

.mb-country-ask__problem {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-error));
}

.mb-country-ask__actions {
  display: flex;
  justify-content: flex-end;
}

.mb-country-ask__button {
  justify-content: center;
  min-width: 160px;
  height: 48px;
  border-radius: 24px;
  font-size: 15px;
  font-weight: 600;
}

@media (max-width: 599px) {
  .mb-country-ask__talk {
    flex-direction: column;
  }

  .mb-country-ask__bubble::before {
    top: -8px;
    left: 50%;
    transform: translateX(-50%) rotate(45deg);
  }

  .mb-country-ask__title {
    font-size: 20px;
    line-height: 26px;
    text-align: center;
  }
}
</style>
