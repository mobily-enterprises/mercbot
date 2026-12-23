<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { useWebPlacementContext } from "@jskit-ai/shell-web/client/placement";
import { accountApi, saidByServer } from "./accountApi.js";
import { ADDRESS_TAKEN, homeAddressStart, homeSlugProblem, toHomeSlug } from "./homeAddress.js";
import { HOME_NAME_MAX, homeNameProblem, useHomes } from "./homesApi.js";
import { BRAND_ORANGE } from "@/theme/palettes.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotCountryStep from "./MercbotCountryStep.vue";
import MercbotHomeAddress from "./MercbotHomeAddress.vue";
import MercbotModeChoice from "./MercbotModeChoice.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotYourName from "./MercbotYourName.vue";
import { shellPreferences } from "./shellPreferences.js";
import { rememberMercbot } from "./mercbotFlight.js";
import { namedAfterEmail, personNameProblem } from "./yourName.js";
import { countryProblem as countryStepProblem, saveCountry, useCountryChoice } from "./countryStep.js";

// A person's first home, made by them (D-295), as a conversation (amazing mode, D-322; scripted, no AI): a big Mercbot,
// its own orange cloud, asks one question at a time, each answered in place with Next, and Back goes to the one before.
// First the person's own name, which the home's welcome greets them by (D-304): what they were known by, or nothing
// when that is only what JSKIT made from their email (the part before its @, "pat.lee+home"). Then where they are, the
// country pre-chosen from the browser and their currency from the country (MercbotCountryStep.vue), or, for someone who
// has a country already (they left every home), theirs, with their own currency as the question before a home keeps it
// (countryStep.js useCountryChoice). Then how they want to use
// Mercbot, Amazing! or Classic (MercbotModeChoice.vue), unless this device has answered already. Then the home's name,
// which can be renamed later (D-103), and last its web address, said to be for good, started from the name. Create home
// saves a changed name first, so the welcome already has it, then the country and the currency, then makes the home at that address and says `made` with
// it; one another home already has gets JSKIT's "-2", which the screen says, with Go to home, before going on. A refusal
// is said in place, at its question, keeping what was typed; while it's made, Create home says it's unavailable but
// keeps the keyboard's focus.
const props = defineProps({
  homes: { type: Array, default: () => [] }
});
const emit = defineEmits(["made"]);
const { create, addressTaken } = useHomes();
const { context, mergeContext } = useWebPlacementContext();

const user = context.value?.user || {};
const known = String(user.displayName || "").trim();

const address = ref("");
const name = ref("");
const addressProblem = ref("");
const nameProblem = ref("");
const person = ref(namedAfterEmail(user) ? "" : known);
const personProblem = ref("");
const { country, currency, follows, start } = useCountryChoice();
onMounted(start);
const countryProblem = ref("");
const problem = ref("");
const busy = ref(false);
const moved = shallowRef(null);

// The questions, in order: the mode when this device hadn't answered it as the screen opened (and Back reaches it).
const MERCBOT = Object.freeze({ id: "mercbot", name: "Mercbot", color: BRAND_ORANGE, shape: "mercbot" });
const asksMode = !shellPreferences.mode;
const steps = computed(() => ["person", "country", ...(asksMode ? ["mode"] : []), "name", "address"]);
const step = ref("person");
const at = computed(() => steps.value.indexOf(step.value));
const said = computed(() => {
  const first = person.value.trim().split(/\s+/u)[0];
  return {
    person: { ask: "Hi! I'm Mercbot. What should I call you?", hint: "" },
    country: { ask: "Where are you? I'll keep things local for you.", hint: "" },
    mode: { ask: `Nice to meet you${first ? `, ${first}` : ""}! How do you want to use me?`, hint: "" },
    name: { ask: "What shall we call your home?", hint: "It's where you and your bots work. You can rename it any time." },
    address: { ask: "And its web address?", hint: "I made one from its name. Change it if you like: this one is for good." }
  }[step.value];
});
// Each question's own check, said in place before going on.
const checks = {
  person: () => { personProblem.value = personNameProblem(person.value); return !personProblem.value; },
  country: () => { countryProblem.value = countryStepProblem(country.value, currency.value); return !countryProblem.value; },
  mode: () => Boolean(shellPreferences.mode),
  name: () => { nameProblem.value = homeNameProblem(name.value); return !nameProblem.value; }
};
function next() {
  if (!checks[step.value]()) return;
  const following = steps.value[at.value + 1];
  if (following === "address" && !address.value.trim()) address.value = toHomeSlug(name.value);
  step.value = following;
}
function back() {
  if (at.value > 0 && !busy.value && !moved.value) step.value = steps.value[at.value - 1];
}
function answer() {
  if (step.value === "address") return make();
  return next();
}
// A refusal at Create home goes back to the question it's about.
const askedAgain = () => {
  if (personProblem.value) step.value = "person";
  else if (countryProblem.value) step.value = "country";
  else if (nameProblem.value) step.value = "name";
  else if (addressProblem.value) step.value = "address";
};

watch(address, () => { addressProblem.value = ""; });
watch(name, () => { nameProblem.value = ""; });
watch(person, () => { personProblem.value = ""; });
watch([country, currency], () => { countryProblem.value = ""; });

// As the new home opens, Mercbot flies from here to its place above the chat (mercbotFlight.js).
const mercbotFace = ref(null);
onBeforeUnmount(() => rememberMercbot(mercbotFace.value ? mercbotFace.value.$el : null));

async function make() {
  if (busy.value) return;
  if (moved.value) return emit("made", moved.value);
  const slug = toHomeSlug(address.value);
  addressProblem.value = homeSlugProblem(slug, props.homes);
  nameProblem.value = homeNameProblem(name.value);
  personProblem.value = personNameProblem(person.value);
  countryProblem.value = countryStepProblem(country.value, currency.value);
  if (addressProblem.value || nameProblem.value || personProblem.value || countryProblem.value) return askedAgain();
  busy.value = true;
  problem.value = "";
  try {
    // The person's own country and currency, read as the page opened, are in place before anything is saved.
    await start();
    // Taken by anyone's home, it's said here, before anything is made (D-295).
    if (await addressTaken(slug)) {
      addressProblem.value = ADDRESS_TAKEN;
      step.value = "address";
      return;
    }
    // The person's name first, so the new home's welcome greets them by it; the page's account button shows it too.
    const personName = person.value.trim();
    if (personName !== known) {
      await accountApi.saveName(personName);
      mergeContext({ user: { ...user, displayName: personName } });
    }
    // Where they are and their currency next, so the new home starts in it; a country the server refuses is said at its step.
    try {
      await saveCountry(country.value, currency.value);
    } catch (error) {
      if (error?.status !== 400) throw error;
      countryProblem.value = saidByServer(error, "Say which country you're in.");
      step.value = "country";
      return;
    }
    const home = await create(name.value.trim(), slug);
    if (home.slug === slug) emit("made", home);
    else moved.value = home;
  } catch (error) {
    problem.value = saidByServer(error, "Your home couldn't be made. Try again.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="mb-first-home">
    <form class="mb-first-home__stage" :class="{ 'mb-first-home__stage--wide': step === 'mode' }" @submit.prevent="answer">
      <div class="mb-first-home__talk">
        <MercbotAvatar ref="mercbotFace" class="mb-first-home__face" :bot="MERCBOT" :size="120" :state="busy ? 'thinking' : 'happy'" />
        <div class="mb-first-home__bubble" aria-live="polite">
          <h1 class="mb-first-home__title">{{ said.ask }}</h1>
          <p v-if="said.hint" class="mb-first-home__lead">{{ said.hint }}</p>
        </div>
      </div>

      <MercbotYourName v-if="step === 'person'" id="mb-first-home-person" v-model="person" :problem="personProblem" autofocus />
      <MercbotCountryStep
        v-else-if="step === 'country'"
        id="mb-first-home-country"
        v-model:country="country"
        v-model:currency="currency"
        :follows="follows"
        :problem="countryProblem"
      />
      <MercbotModeChoice v-else-if="step === 'mode'" @chosen="next" />
      <v-text-field
        v-else-if="step === 'name'"
        id="mb-first-home-name"
        v-model="name"
        label="Home name"
        :maxlength="HOME_NAME_MAX"
        :error-messages="nameProblem"
        placeholder="For example, The Smiths"
        persistent-placeholder
        autocomplete="off"
        autofocus
        variant="outlined" density="comfortable"
      />
      <MercbotHomeAddress v-else id="mb-first-home-address" autofocus v-model="address" :problem="addressProblem" :readonly="Boolean(moved)" />

      <p v-if="moved" class="mb-first-home__moved" role="status">
        Another home has that web address, so yours is at {{ homeAddressStart() }}{{ moved.slug }}.
      </p>
      <p v-if="problem" class="mb-first-home__problem" role="alert">{{ problem }}</p>
      <div v-if="step !== 'mode'" class="mb-first-home__actions">
        <v-btn v-if="at > 0 && !moved" variant="text" prepend-icon="$arrowBack" @click="back">Back</v-btn>
        <MercbotPill type="submit" tone="dark" class="mb-first-home__button" :aria-disabled="busy ? 'true' : undefined">
          {{ step !== "address" ? "Next" : moved ? "Go to home" : busy ? "Creating…" : "Create home" }}
        </MercbotPill>
      </div>
      <div v-else class="mb-first-home__actions">
        <v-btn variant="text" prepend-icon="$arrowBack" @click="back">Back</v-btn>
      </div>
      <p class="mb-first-home__count" aria-hidden="true">{{ at + 1 }} of {{ steps.length }}</p>
    </form>
  </main>
</template>

<style scoped>
.mb-first-home {
  position: fixed;
  inset: 0;
  overflow: auto;
  background: rgb(var(--v-theme-background));
  color: rgb(var(--v-theme-on-background));
}

.mb-first-home__stage {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: min(460px, calc(100vw - 32px));
  margin: max(24px, calc((100vh - 640px) / 2)) auto 24px;
}

.mb-first-home__stage--wide {
  width: min(760px, calc(100vw - 32px));
}

/* Mercbot, big, and what it says in a bubble beside it, pointing at it. */
.mb-first-home__talk {
  display: flex;
  align-items: center;
  gap: 16px;
}

.mb-first-home__face {
  flex: none;
}

.mb-first-home__bubble {
  position: relative;
  flex: 1;
  padding: 16px 20px;
  border-radius: 24px;
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-first-home__bubble::before {
  position: absolute;
  top: 50%;
  left: -8px;
  width: 16px;
  height: 16px;
  background: inherit;
  content: "";
  transform: translateY(-50%) rotate(45deg);
}

.mb-first-home__title {
  margin: 0;
  font-size: 24px;
  font-weight: 400;
  line-height: 30px;
}

.mb-first-home__lead {
  margin: 6px 0 0;
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-first-home__moved,
.mb-first-home__problem {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
}

.mb-first-home__problem {
  color: rgb(var(--v-theme-error));
}

.mb-first-home__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

/* The Front page's pill (docs/ui-style.md, "Front page"): 48px high, half that round, 15px/600. */
.mb-first-home__button {
  justify-content: center;
  min-width: 160px;
  height: 48px;
  border-radius: 24px;
  font-size: 15px;
  font-weight: 600;
}

.mb-first-home__count {
  margin: 0;
  font-size: 12px;
  line-height: 16px;
  text-align: center;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* On a phone Mercbot stands above what it says. */
@media (max-width: 599px) {
  .mb-first-home__talk {
    flex-direction: column;
  }

  .mb-first-home__bubble::before {
    top: -8px;
    left: 50%;
    transform: translateX(-50%) rotate(45deg);
  }

  .mb-first-home__title {
    font-size: 20px;
    line-height: 26px;
    text-align: center;
  }

  .mb-first-home__lead {
    text-align: center;
  }
}
</style>
