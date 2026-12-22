<script setup>
import MercbotPill from "../mercbot/MercbotPill.vue";
import { computed, onMounted, reactive, ref } from "vue";
import { DEFAULT_THEME, THEME_CHOICES, checkTheme } from "@local/apps/shared";
import { APP_SWATCHES } from "@/theme/palettes.js";
import { supportedTimeZones } from "@/browser.js";
import { currencyChoices } from "@local/account/shared/countries";
import { currentLanguage } from "../mercbot/shellPreferences.js";
import { appsApi, errorText } from "./appsApi.js";
import AppTheme from "./AppTheme.vue";
import AppPictureFailed from "./AppPictureFailed.vue";

// How the home's apps look (D-35, stage 3): colour, light or dark, font, corners, density and a
// logo. Owners and admins change it; everyone sees it. Each app can change its colour and density
// in its own details. Beside it, the home's time zone (D-140), which "today" in its apps is in, and its currency, which
// their money shows in, each saved as it's chosen.
const emit = defineEmits(["notify"]);
const LABELS = {
  mode: { light: "Light", dark: "Dark", system: "Each person's own choice" },
  font: { system: "Standard", classic: "Classic", serif: "Serif", rounded: "Rounded" },
  corners: { square: "Square", soft: "Soft", round: "Round" },
  density: { comfortable: "Comfortable", compact: "Compact" }
};

const draft = reactive({ ...DEFAULT_THEME });
const saved = ref("");
const canManage = ref(false);
const loading = ref(true);
// The look couldn't be read: said in the tab, with Try again, rather than the default look shown as the home's.
const loadProblem = ref("");
const saving = ref(false);
const problems = computed(() => checkTheme({ ...draft }));
const changed = computed(() => JSON.stringify(draft) !== saved.value);
const items = (key) => THEME_CHOICES[key].map((value) => ({ value, title: LABELS[key][value] }));
// UTC first, as a home's zone is until one is chosen, which the browser's own list leaves out.
const ZONES = ["UTC", ...supportedTimeZones().filter((zone) => zone !== "UTC")].map((zone) => ({ value: zone, title: zone.replaceAll("_", " ") }));
const timeZone = ref("UTC");
const zoneTitle = computed(() => timeZone.value.replaceAll("_", " "));
// What's typed in the field. Vuetify keeps the chosen zone's name there, so typing went after it ("UTCPerth", which
// matches nothing): focused, the field's search starts empty, the zone it has shown as its placeholder.
const zoneSearch = ref("");
function zoneFocused(focused) {
  if (focused) zoneSearch.value = "";
}
async function chooseZone(zone) {
  if (!zone || zone === timeZone.value) return;
  try {
    timeZone.value = (await appsApi.setTimeZone(zone)).timeZone;
    emit("notify", `Saved. "Today" in this home's apps is now ${zoneTitle.value}'s.`);
  } catch (error) {
    emit("notify", errorText(error, "That couldn't be saved."), "error");
  }
}

// Every currency there is, named in the person's language ("Euro (EUR)"); the home's is the one its money shows in.
const CURRENCIES = currencyChoices(currentLanguage());
const currency = ref(null);
const currencyTitle = (code) => CURRENCIES.find((choice) => choice.value === code)?.title || code;
async function chooseCurrency(code) {
  if (!code || code === currency.value) return;
  try {
    currency.value = (await appsApi.setCurrency(code)).currency;
    emit("notify", `Saved. Money in this home's apps now shows in ${currencyTitle(currency.value)}.`);
  } catch (error) {
    emit("notify", errorText(error, "That couldn't be saved."), "error");
  }
}

async function load() {
  loading.value = true;
  loadProblem.value = "";
  try {
    const { theme, timeZone: zone, currency: code, canManage: manages } = await appsApi.theme();
    Object.assign(draft, DEFAULT_THEME, theme || {});
    timeZone.value = zone || "UTC";
    currency.value = code || null;
    canManage.value = manages;
    saved.value = JSON.stringify(draft);
  } catch (error) {
    loadProblem.value = errorText(error, "The look couldn't load.");
  } finally {
    loading.value = false;
  }
}
onMounted(load);

// A logo that couldn't load (a file that isn't the picture it says it is) shows the picture icon in its box in the
// preview, named "Logo that couldn't load", until another is chosen (`failedLogo` is the one that didn't).
const failedLogo = ref("");
const logoFailed = () => (failedLogo.value = draft.logo || "");

function pickLogo(files) {
  const file = [].concat(files || [])[0];
  if (!file) return (draft.logo = null);
  const reader = new FileReader();
  reader.onload = () => (draft.logo = String(reader.result));
  reader.readAsDataURL(file);
}

async function save() {
  saving.value = true;
  try {
    Object.assign(draft, (await appsApi.setTheme({ ...draft })).theme);
    saved.value = JSON.stringify(draft);
    emit("notify", "Saved. Every app in this home uses the new look.");
  } catch (error) {
    emit("notify", errorText(error, "That couldn't be saved."), "error");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <v-skeleton-loader v-if="loading" type="article, actions" />
  <v-alert v-else-if="loadProblem" type="error" variant="tonal" density="compact" data-testid="look-problem">
    {{ loadProblem }}
    <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
  </v-alert>
  <div v-else class="apps-look">
    <!-- Two named regions, so a screen reader tells the look's own Save from the preview's pretend one. -->
    <section class="apps-look__form" aria-label="How this home's apps look">
      <div class="text-on-surface-variant mb-3">How this home's apps look, inside Mercbot and on public pages. {{ canManage ? "" : "Only the home's owners and admins can change it." }}</div>
      <div class="mb-text-12 text-on-surface-variant mb-1">Colour</div>
      <div class="d-flex flex-wrap align-center ga-2 mb-2">
        <!-- The colour chosen is ringed, as a tile's colour is (AppIconPicker.vue); no Material elevation (section 5). -->
        <button v-for="swatch in APP_SWATCHES" :key="swatch" type="button" :disabled="!canManage" :aria-label="`Use ${swatch}`" :aria-pressed="draft.color === swatch" class="apps-look__swatch" :class="{ 'apps-look__swatch--on': draft.color === swatch }" :style="{ background: swatch }" @click="draft.color = swatch" />
        <v-text-field v-model="draft.color" label="Or a colour code" variant="outlined" density="compact" hide-details :disabled="!canManage" class="apps-look__code" />
      </div>
      <!-- readable-check: allow selection-field - data: THEME_CHOICES (@local/apps/shared) and LABELS above are fixed lists -->
      <v-select v-model="draft.mode" :items="items('mode')" label="Light or dark" variant="outlined" density="comfortable" :disabled="!canManage" class="mb-2" />
      <!-- readable-check: allow selection-field - data: THEME_CHOICES (@local/apps/shared) and LABELS above are fixed lists -->
      <v-select v-model="draft.font" :items="items('font')" label="Font" variant="outlined" density="comfortable" :disabled="!canManage" class="mb-2" />
      <!-- readable-check: allow selection-field - data: THEME_CHOICES (@local/apps/shared) and LABELS above are fixed lists -->
      <v-select v-model="draft.corners" :items="items('corners')" label="Corners" variant="outlined" density="comfortable" :disabled="!canManage" class="mb-2" />
      <!-- readable-check: allow selection-field - data: THEME_CHOICES (@local/apps/shared) and LABELS above are fixed lists -->
      <v-select v-model="draft.density" :items="items('density')" label="Spacing" variant="outlined" density="comfortable" :disabled="!canManage" class="mb-2" />
      <!-- readable-check: allow selection-field - data: the time zones the browser knows (Intl), a fixed list -->
      <v-autocomplete
        v-model:search="zoneSearch"
        :model-value="timeZone"
        :items="ZONES"
        label="Time zone"
        :placeholder="zoneTitle"
        hint="Dates such as today and this week in the home's apps follow it"
        persistent-hint
        variant="outlined"
        density="comfortable"
        :disabled="!canManage"
        class="mb-4"
        @update:model-value="chooseZone"
        @update:focused="zoneFocused"
      />
      <!-- readable-check: allow selection-field - data: the currencies the browser knows (Intl), a fixed list -->
      <v-autocomplete
        :model-value="currency"
        :items="CURRENCIES"
        label="Currency"
        placeholder="None: amounts show without a sign"
        hint="Money in the home's apps shows in it, such as €1,234.56"
        persistent-hint
        variant="outlined"
        density="comfortable"
        :disabled="!canManage"
        class="mb-4"
        @update:model-value="chooseCurrency"
      />
      <div class="d-flex align-center ga-2 mb-2">
        <v-file-input accept="image/png,image/jpeg,image/webp" label="Logo (PNG, JPEG or WebP, up to 200 KB)" variant="outlined" density="comfortable" hide-details prepend-icon="" :disabled="!canManage" @update:model-value="pickLogo" />
        <v-btn v-if="draft.logo" variant="text" size="small" :disabled="!canManage" @click="draft.logo = null">Remove logo</v-btn>
      </div>
      <div v-for="problem in problems" :key="problem" class="text-error mb-1">{{ problem }}</div>
      <div v-if="canManage" class="d-flex justify-end mt-2">
        <MercbotPill tone="dark" :disabled="saving || !changed || problems.length > 0" @click="save">{{ saving ? "Saving…" : "Save" }}</MercbotPill>
      </div>
    </section>

    <section class="apps-look__preview" aria-labelledby="apps-look-preview">
      <div id="apps-look-preview" class="mb-text-12 text-on-surface-variant mb-2">Preview</div>
      <AppTheme :theme="{ ...draft }">
        <v-sheet color="surface-container-low" rounded="lg" class="pa-4">
          <div class="d-flex align-center ga-3 mb-4">
            <AppPictureFailed v-if="draft.logo && draft.logo === failedLogo" kind="Logo" :size="32" />
            <v-img v-else-if="draft.logo" :src="draft.logo" alt="" width="32" height="32" max-width="32" contain @error="logoFailed" />
            <span>Your app</span>
          </div>
          <v-text-field label="Name" variant="outlined" class="mb-2" />
          <div class="d-flex ga-2 mb-4">
            <v-chip color="primary" variant="tonal">Active</v-chip>
            <v-chip variant="tonal">New</v-chip>
          </div>
          <div class="d-flex ga-2">
            <v-btn color="primary" variant="flat">Save</v-btn>
            <v-btn variant="text">Cancel</v-btn>
          </div>
        </v-sheet>
      </AppTheme>
    </section>
  </div>
</template>

<style scoped>
.apps-look {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 24px;
}
@media (max-width: 599px) {
  .apps-look {
    grid-template-columns: 1fr;
  }
}
/* A colour to choose: a 28px circle of it, as a tile's colours are (AppIconPicker.vue). */
.apps-look__swatch {
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  cursor: pointer;
}
.apps-look__swatch:disabled {
  cursor: default;
}
.apps-look__swatch--on {
  outline: 2px solid rgb(var(--v-theme-on-surface));
  outline-offset: 2px;
}
.apps-look__swatch:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
.apps-look__code {
  max-width: 180px;
}
</style>
