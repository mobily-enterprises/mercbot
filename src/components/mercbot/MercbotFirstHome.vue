<script setup>
import { ref, shallowRef, watch } from "vue";
import { useWebPlacementContext } from "@jskit-ai/shell-web/client/placement";
import { accountApi, saidByServer } from "./accountApi.js";
import { ADDRESS_TAKEN, homeAddressStart, homeSlugProblem, toHomeSlug } from "./homeAddress.js";
import { HOME_NAME_MAX, homeNameProblem, useHomes } from "./homesApi.js";
import MercbotHomeAddress from "./MercbotHomeAddress.vue";
import MercbotPill from "./MercbotPill.vue";

// A person's first home, made by them (D-295): the first thing Mercbot asks, with no home yet, is the home's address,
// said to be for good, then its name, which can be renamed later (D-103). Create home makes it at that address and says
// `made` with it; one another home already has gets JSKIT's "-2", which the screen says, with Go to home, before going
// on. Last it asks the person's own name, which the home's welcome greets them by (D-304): what they were known by, or
// nothing when that is only what JSKIT made from their email (the part before its @, "pat.lee+home"); Create home
// saves a changed one first, so the welcome already has it. A refusal is said in place, keeping what was typed; while
// it's made, Create home says it's unavailable but keeps the keyboard's focus. It is a Front page (docs/ui-style.md): a
// display-size title and the 48px pill.
const props = defineProps({
  homes: { type: Array, default: () => [] }
});
const emit = defineEmits(["made"]);
const { create, addressTaken } = useHomes();
const { context, mergeContext } = useWebPlacementContext();

/** The longest name JSKIT keeps for a person. */
const PERSON_NAME_MAX = 120;
const user = context.value?.user || {};
const known = String(user.displayName || "").trim();
// JSKIT names an account made with an email after the part before its @: not a name to be greeted by.
const madeFromEmail = known === String(user.email || "").split("@")[0];

const address = ref("");
const name = ref("");
const addressProblem = ref("");
const nameProblem = ref("");
const person = ref(madeFromEmail ? "" : known);
const personProblem = ref("");
const problem = ref("");
const busy = ref(false);
const moved = shallowRef(null);

watch(address, () => { addressProblem.value = ""; });
watch(name, () => { nameProblem.value = ""; });
watch(person, () => { personProblem.value = ""; });

/** What stops `typed` being the person's name, said in place: "" when it may be saved. */
function personNameProblem(typed) {
  const kept = String(typed || "").trim();
  if (!kept) return "Say what your bots should call you.";
  return kept.length > PERSON_NAME_MAX ? `Your name can be at most ${PERSON_NAME_MAX} characters.` : "";
}

async function make() {
  if (busy.value) return;
  if (moved.value) return emit("made", moved.value);
  const slug = toHomeSlug(address.value);
  addressProblem.value = homeSlugProblem(slug, props.homes);
  nameProblem.value = homeNameProblem(name.value);
  personProblem.value = personNameProblem(person.value);
  if (addressProblem.value || nameProblem.value || personProblem.value) return;
  busy.value = true;
  problem.value = "";
  try {
    // Taken by anyone's home, it's said here, before anything is made (D-295).
    if (await addressTaken(slug)) {
      addressProblem.value = ADDRESS_TAKEN;
      return;
    }
    // The person's name first, so the new home's welcome greets them by it; the page's account button shows it too.
    const personName = person.value.trim();
    if (personName !== known) {
      await accountApi.saveName(personName);
      mergeContext({ user: { ...user, displayName: personName } });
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
    <form class="mb-first-home__stage" @submit.prevent="make">
      <h1 class="mb-first-home__title">Make your home</h1>
      <p class="mb-first-home__lead">Your home is where you and your bots work. First, choose its web address.</p>
      <MercbotHomeAddress id="mb-first-home-address" autofocus v-model="address" :problem="addressProblem" :readonly="Boolean(moved)" />
      <v-text-field
        id="mb-first-home-name"
        v-model="name"
        label="Home name"
        :maxlength="HOME_NAME_MAX"
        :readonly="Boolean(moved)"
        :error-messages="nameProblem"
        hint="You can rename it any time in Settings."
        persistent-hint
        placeholder="For example, The Smiths"
        persistent-placeholder
        autocomplete="off"
        variant="outlined" density="comfortable"
      />
      <v-text-field
        id="mb-first-home-person"
        v-model="person"
        label="Your name"
        :maxlength="PERSON_NAME_MAX"
        :readonly="Boolean(moved)"
        :error-messages="personProblem"
        hint="What your bots call you. You can change it any time in Your account."
        persistent-hint
        autocomplete="name"
        variant="outlined" density="comfortable"
      />
      <p v-if="moved" class="mb-first-home__moved" role="status">
        Another home has that web address, so yours is at {{ homeAddressStart() }}{{ moved.slug }}.
      </p>
      <p v-if="problem" class="mb-first-home__problem" role="alert">{{ problem }}</p>
      <MercbotPill type="submit" tone="dark" class="mb-first-home__button" :aria-disabled="busy ? 'true' : undefined">
        {{ moved ? "Go to home" : busy ? "Creating…" : "Create home" }}
      </MercbotPill>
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
  gap: 16px;
  width: min(420px, calc(100vw - 48px));
  margin: max(24px, calc((100vh - 760px) / 2 + 100px)) auto 24px;
}

/* The Front page's display size, as the intro's titles (MercbotIntro.vue). */
.mb-first-home__title {
  margin: 0;
  font-size: 30px;
  font-weight: 400;
  line-height: 37px;
  text-align: center;
}

.mb-first-home__lead {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 20px;
  text-align: center;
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

/* The Front page's pill (docs/ui-style.md, "Front page"): 48px high, half that round, 15px/600, 288px wide. */
.mb-first-home__button {
  align-self: center;
  justify-content: center;
  width: 288px;
  max-width: 100%;
  height: 48px;
  margin-top: 8px;
  border-radius: 24px;
  font-size: 15px;
  font-weight: 600;
}

@media (max-width: 599px) {
  .mb-first-home__title {
    font-size: 24px;
    line-height: 30px;
  }
}
</style>
