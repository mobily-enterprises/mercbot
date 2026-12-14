<script setup>
import { ref, watch } from "vue";
import { useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { saidByServer } from "./accountApi.js";
import { ADDRESS_TAKEN, homeAddressStart, homeSlugProblem, toHomeSlug } from "./homeAddress.js";
import { HOME_NAME_MAX, useHomes } from "./homesApi.js";
import MercbotHomeAddress from "./MercbotHomeAddress.vue";
import MercbotPill from "./MercbotPill.vue";
import { useReturnFocus } from "./useReturnFocus.js";
import { usePhone } from "./usePhone.js";

// New home (D-36), from the home switcher and Your account → Your homes: only the home's name (D-109) and its address (D-295), which follows the name
// as it's typed until the person types one of their own, and is said to be for good. An address one of their homes has
// is refused in place; one another home has gets JSKIT's "-2", which the dialog says before going on. Create home makes
// the home and goes there, where it starts with just Mercbot, whose welcome chat offers bots to start with, and Add bots adds more whenever the
// person likes. Nothing about its bots is set here. On a phone it fills the screen. While the home is made, Create home
// says it's unavailable but keeps the keyboard's focus.
const open = defineModel("open", { type: Boolean, default: false });
useReturnFocus(open);

const paths = usePaths();
const router = useRouter();
const { create, load, addressTaken } = useHomes();
const phone = usePhone();

const name = ref("");
const address = ref("");
// Whether the person typed the address themself: until then it follows the name.
const addressTyped = ref(false);
const addressProblem = ref("");
const busy = ref(false);
const problem = ref("");
// The home made at another address than the one asked for, which the dialog says before going there.
const moved = ref(null);
const nameInput = ref(null);

watch(open, (value) => {
  if (!value) return;
  name.value = "";
  address.value = "";
  addressTyped.value = false;
  addressProblem.value = "";
  problem.value = "";
  moved.value = null;
});

watch(name, (value) => {
  if (!addressTyped.value) address.value = toHomeSlug(value);
});

function typeAddress(value) {
  address.value = value;
  addressTyped.value = true;
  addressProblem.value = "";
}

function close() {
  if (!busy.value) open.value = false;
}

/** Goes to `home`'s page, closing the dialog: from the home switcher, or from Your account, outside any home. */
async function goTo(home) {
  open.value = false;
  await router.push(paths.page("/", { surface: "home", params: { workspaceSlug: home.slug } }));
}

/** Makes the home at the address asked for, then goes there, or first says the address it got instead. */
async function createHome() {
  const wanted = name.value.trim();
  if (!wanted || busy.value) return;
  if (moved.value) return goTo(moved.value);
  busy.value = true;
  problem.value = "";
  try {
    const slug = toHomeSlug(address.value);
    addressProblem.value = homeSlugProblem(slug, (await load()) || []) || ((await addressTaken(slug)) ? ADDRESS_TAKEN : "");
    if (addressProblem.value) return;
    const home = await create(wanted, slug);
    if (home.slug === slug) await goTo(home);
    else moved.value = home;
  } catch (error) {
    problem.value = saidByServer(error, "That home couldn't be made. Try again.");
  } finally {
    busy.value = false;
  }
}

</script>

<template>
  <v-dialog :model-value="open" width="auto" :fullscreen="phone" :persistent="busy" aria-label="New home" @update:model-value="close" @after-enter="nameInput?.focus()">
    <div class="mb-ctemp mb-newhome" :class="{ 'mb-ctemp--phone': phone }">
      <div class="mb-ctemp__head">
        <button v-if="phone" type="button" class="mb-ctemp__close" aria-label="Close" :disabled="busy" @click="close">
          <v-icon icon="$close" size="18" />
        </button>
        <h2 class="mb-ctemp__title">New home</h2>
        <button v-if="!phone" type="button" class="mb-ctemp__close" aria-label="Close" :disabled="busy" @click="close">
          <v-icon icon="$close" size="14" />
        </button>
      </div>

      <form class="mb-ctemp__body mb-newhome__body" @submit.prevent="createHome">
        <div class="mb-ctemp__scroll">
          <p class="mb-newhome__intro">Your home starts with Mercbot, which helps you add the bots you need.</p>
          <div class="mb-newhome__fields">
            <v-text-field
              id="mb-newhome-name"
              label="Name your home"
              ref="nameInput"
              v-model="name"
              class="mb-newhome__input"
              :maxlength="HOME_NAME_MAX"
              placeholder="For example, The Smiths"
              persistent-placeholder
              variant="outlined" density="comfortable" hide-details="auto"
            />
            <MercbotHomeAddress
              id="mb-newhome-address"
              :model-value="address"
              :problem="addressProblem"
              :readonly="Boolean(moved)"
              @update:model-value="typeAddress"
            />
          </div>
        </div>
        <p v-if="moved" class="mb-newhome__moved" role="status">
          Another home has that web address, so yours is at {{ homeAddressStart() }}{{ moved.slug }}.
        </p>
        <p v-if="problem" class="mb-ctemp__error" role="alert">{{ problem }}</p>
        <div class="mb-ctemp__foot">
          <MercbotPill v-if="!moved" :disabled="busy" @click="close">Cancel</MercbotPill>
          <MercbotPill type="submit" tone="dark" :disabled="!name.trim()" :aria-disabled="busy ? 'true' : undefined">
            {{ moved ? "Go to home" : busy ? "Creating…" : "Create home" }}
          </MercbotPill>
        </div>
      </form>
    </div>
  </v-dialog>
</template>

<style scoped src="./MercbotChangeTemplateDialog.css"></style>
<style scoped>
/* Only a name: as tall as it needs, not the size of a gallery. */
.mb-newhome:not(.mb-ctemp--phone) {
  width: min(480px, calc(100vw - 48px));
  height: auto;
}

.mb-newhome__body {
  display: flex;
  flex-direction: column;
}

.mb-newhome__intro {
  margin: 0 0 14px;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-newhome__fields {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mb-newhome__input {
  width: 100%;
}

.mb-newhome__moved {
  margin: 0 var(--mb-tbrowse-gutter) 8px;
  font-size: 13px;
  line-height: 18px;
}

</style>
