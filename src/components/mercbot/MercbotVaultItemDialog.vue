<script setup>
import { computed, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { vaultProblem } from "@local/account/shared/vault";
import SelectField from "@jskit-ai/http-web/client/components/SelectField";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotVaultPhoto from "./MercbotVaultPhoto.vue";
import { saidByServer } from "./accountApi.js";
import { saveVaultItem } from "./vaultSave.js";

// A Vault item's dialog (D-17, D-263), in Mercbot's dialog frame (MercbotDialogFrame, which gives the focus back as it
// closes): a new login, card, secret or contact info, or one changed in place (`item`), by the home's owners and admins.
// Settings → Vault and a chat's Vault card open it. It saves only when its required fields are filled in, by the rules
// the server checks (shared/vault.js), and once something is typed says what's still missing. Changing an item, its hidden fields start empty and are kept when left so: only
// what's typed replaces them. `submit` saves another way (a Vault card adds through its chat, botCards.js). Its fields are
// Vuetify's (docs/ui-style.md, section 6); a hidden one's eye button sits inside it, named apart from the field's label.
const kind = defineModel({ type: String, default: "" });

const props = defineProps({
  // The item changed, or null for a new one.
  item: { type: Object, default: null },
  // A new item's details given already (a Vault card's label and website).
  preset: { type: Object, default: () => ({}) },
  // How the item is saved: (kind, data, item) => the saved item.
  submit: { type: Function, default: saveVaultItem }
});
const emit = defineEmits(["saved"]);

const EMPTY = Object.freeze({
  login: { website: "", username: "", password: "", notes: "" },
  card: { number: "", expiry: "", code: "", name: "", nickname: "", billing: "" },
  secret: { name: "", value: "", notes: "" },
  contact: { label: "", fullName: "", address: "", address2: "", city: "", region: "", postalCode: "", country: "", phone: "", email: "" }
});
// What an empty hidden field stands for while an item is changed: its saved value, which the server keeps. A stand-in
// that passes the same rules, for the check only; it's never sent.
const KEPT = Object.freeze({ password: "kept", value: "kept", number: "4242424242424242" });

// `shownKind` keeps the form shown while the dialog closes.
const shownKind = ref("");
const form = ref({});
const error = ref("");
const saving = ref(false);
const showHidden = ref(false);
const billing = ref(false);
const fromPhoto = ref(false);
const editing = computed(() => Boolean(props.item));

// The form as it opened, so what can't be saved yet is said only once something has been typed.
const opened = ref("");
watch(kind, (value) => {
  if (!value) return;
  shownKind.value = value;
  const plain = props.item ? { ...props.item.data, secret: undefined } : props.preset;
  form.value = Object.fromEntries(Object.keys(EMPTY[value]).map((field) => [field, String(plain?.[field] ?? "")]));
  if (value === "card" && props.item) form.value.number = "";
  opened.value = JSON.stringify(form.value);
  error.value = "";
  showHidden.value = false;
  billing.value = false;
  fromPhoto.value = false;
}, { flush: "sync", immediate: true });

// What a photo showed fills the contact form; the person checks it before saving.
function fillContact(fields) {
  Object.assign(form.value, fields);
  fromPhoto.value = true;
}

const checked = computed(() => {
  if (!editing.value) return form.value;
  const stand = Object.fromEntries(Object.entries(KEPT).filter(([field]) => field in form.value && !String(form.value[field]).trim()));
  return { ...form.value, ...stand };
});
const valid = computed(() => Boolean(kind.value) && !vaultProblem(kind.value, checked.value));
// Why Save can't be taken yet, in the rules the server checks, once something has been typed: never a disabled Save alone.
const missing = computed(() => (kind.value && JSON.stringify(form.value) !== opened.value ? vaultProblem(kind.value, checked.value)?.message || "" : ""));

// A new login, secret or card starts in its first field, once the dialog has come in (Vuetify's dialog then leaves the
// focus where it is): unless the person has already gone to a field, which keeps it. Vuetify's own autofocus focuses
// later, whatever has the focus by then, so what was being typed in another field went into the first.
const firstField = ref(null);
function focusFirstField() {
  if (editing.value || document.activeElement?.closest(".mb-item__fields")) return;
  firstField.value?.focus();
}

// Once it has finished closing (unless it opened again meanwhile), what was typed, a password among it, is let go: it's
// kept until then so the closing dialog looks as it did.
function closed() {
  if (kind.value) return;
  form.value = {};
  shownKind.value = "";
}

async function save() {
  if (!valid.value || saving.value) return;
  saving.value = true;
  error.value = "";
  try {
    const data = { ...form.value };
    const saved = await props.submit(kind.value, data, props.item);
    emit("saved", saved);
    kind.value = "";
  } catch (failure) {
    error.value = saidByServer(failure, "That couldn't be saved. Try again.");
  } finally {
    saving.value = false;
  }
}

const COUNTRIES = ["Australia", "Austria", "Belgium", "Brazil", "Canada", "Denmark", "Finland", "France", "Germany", "Greece", "India", "Ireland", "Italy", "Japan", "Mexico", "Netherlands", "New Zealand", "Norway", "Poland", "Portugal", "Singapore", "South Africa", "Spain", "Sweden", "Switzerland", "United Kingdom", "United States"];
// A country read from a photo that the list doesn't name is offered too, so the form shows what was read.
const countries = computed(() => (form.value.country && !COUNTRIES.includes(form.value.country) ? [...COUNTRIES, form.value.country].sort() : COUNTRIES));
const NAMES = { login: "login", card: "card", secret: "secret", contact: "contact info" };
const title = computed(() => (editing.value ? `Change ${props.item.label}` : `New ${NAMES[shownKind.value] || ""}`));
// Each form's Save says what it saves.
const saveWords = computed(() => (editing.value ? "Save changes" : `Save ${NAMES[shownKind.value] || ""}`));
// A hidden field's hint while an item is changed.
const keptHint = computed(() => (editing.value ? "Leave empty to keep the saved one" : ""));
</script>

<template>
  <MercbotDialogFrame
    :open="Boolean(kind)"
    :title="title"
    :width="shownKind === 'contact' || shownKind === 'card' ? 520 : 420"
    form="mb-item"
    scrim="scrim"
    :opacity="0.5"
    @close="kind = ''"
    @submit="save"
    @after-enter="focusFirstField"
    @after-leave="closed"
  >
    <div class="mb-item__fields">
      <template v-if="shownKind === 'login'">
        <v-text-field ref="firstField" v-model="form.website" label="Website" placeholder="example.com" persistent-placeholder prepend-inner-icon="$key" required variant="outlined" density="comfortable" hide-details="auto" />
        <v-text-field v-model="form.username" label="Username or email (optional)" variant="outlined" density="comfortable" hide-details="auto" />
        <v-text-field v-model="form.password" label="Password" type="password" autocomplete="new-password" :placeholder="keptHint" :persistent-placeholder="editing" :required="!editing" variant="outlined" density="comfortable" hide-details="auto" />
        <v-textarea v-model="form.notes" label="Notes (optional)" rows="2" auto-grow :placeholder="keptHint" :persistent-placeholder="editing" variant="outlined" density="comfortable" hide-details="auto" />
        <p class="mb-item__note">Your bots can use this login to sign in for you.</p>
      </template>

      <template v-else-if="shownKind === 'secret'">
        <v-text-field ref="firstField" v-model="form.name" label="Name" placeholder="Office Wi-Fi" persistent-placeholder required variant="outlined" density="comfortable" hide-details="auto" />
        <v-text-field v-model="form.value" label="Value" :type="showHidden ? 'text' : 'password'" autocomplete="off" :placeholder="keptHint" :persistent-placeholder="editing" :required="!editing" variant="outlined" density="comfortable" hide-details="auto">
          <template #append-inner>
            <MercbotIconButton :icon="showHidden ? '$visibilityOff' : '$visibility'" :label="showHidden ? 'Hide the value' : 'Show the value'" tone="bare" size="small" @click="showHidden = !showHidden" />
          </template>
        </v-text-field>
        <v-textarea v-model="form.notes" label="Notes (optional)" rows="2" auto-grow :placeholder="keptHint" :persistent-placeholder="editing" variant="outlined" density="comfortable" hide-details="auto" />
        <p class="mb-item__note">Everyone in the home can see it. Your bots never do.</p>
      </template>

      <template v-else-if="shownKind === 'card'">
        <p class="mb-item__note">Type the card's details: cards aren't read from photos, so a card's number never goes to an AI.</p>
        <v-text-field ref="firstField" v-model="form.number" label="Card number" inputmode="numeric" autocomplete="cc-number" :placeholder="keptHint" :persistent-placeholder="editing" variant="outlined" density="comfortable" hide-details="auto" />
        <div class="mb-item__pair">
          <v-text-field v-model="form.expiry" class="mb-item__short" label="Expiry" placeholder="MM/YY" persistent-placeholder autocomplete="cc-exp" variant="outlined" density="comfortable" hide-details="auto" />
          <v-text-field v-model="form.code" label="Security code (optional)" :type="showHidden ? 'text' : 'password'" inputmode="numeric" autocomplete="cc-csc" :placeholder="keptHint" :persistent-placeholder="editing" variant="outlined" density="comfortable" hide-details="auto">
            <template #append-inner>
              <MercbotIconButton :icon="showHidden ? '$visibilityOff' : '$visibility'" :label="showHidden ? 'Hide the code' : 'Show the code'" tone="bare" size="small" @click="showHidden = !showHidden" />
            </template>
          </v-text-field>
        </div>
        <div class="mb-item__pair">
          <v-text-field v-model="form.name" label="Name on card (optional)" autocomplete="cc-name" variant="outlined" density="comfortable" hide-details="auto" />
          <v-text-field v-model="form.nickname" label="Nickname (optional)" variant="outlined" density="comfortable" hide-details="auto" />
        </div>
        <button v-if="!billing && !editing" type="button" class="mb-item__link" @click="billing = true">+ Add a billing address <span class="mb-item__optional">(optional)</span></button>
        <v-textarea v-else v-model="form.billing" label="Billing address (optional)" rows="2" auto-grow :placeholder="keptHint" :persistent-placeholder="editing" variant="outlined" density="comfortable" hide-details="auto" />
        <p class="mb-item__note">Your bots never see the card number.</p>
      </template>

      <template v-else-if="shownKind === 'contact'">
        <template v-if="!editing">
          <MercbotVaultPhoto @read="fillContact" />
          <p class="mb-item__or"><span>or enter it</span></p>
          <p v-if="fromPhoto" class="mb-item__note" role="status">Filled in from the photo. Check each detail before saving.</p>
        </template>
        <div class="mb-item__pair">
          <v-text-field v-model="form.label" label="Label (optional)" placeholder="Home" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
          <v-text-field v-model="form.fullName" label="Full name" autocomplete="name" variant="outlined" density="comfortable" hide-details="auto" />
        </div>
        <v-text-field v-model="form.address" label="Address" autocomplete="address-line1" variant="outlined" density="comfortable" hide-details="auto" />
        <v-text-field v-model="form.address2" label="Address line 2 (optional)" autocomplete="address-line2" variant="outlined" density="comfortable" hide-details="auto" />
        <div class="mb-item__pair">
          <v-text-field v-model="form.city" label="City" autocomplete="address-level2" variant="outlined" density="comfortable" hide-details="auto" />
          <v-text-field v-model="form.region" label="State or region (optional)" autocomplete="address-level1" variant="outlined" density="comfortable" hide-details="auto" />
        </div>
        <div class="mb-item__pair">
          <v-text-field v-model="form.postalCode" label="Postal code" autocomplete="postal-code" variant="outlined" density="comfortable" hide-details="auto" />
          <!-- readable-check: allow selection-field - data: COUNTRIES above, a fixed list, with the country a photo read -->
          <SelectField v-model="form.country" label="Country" :items="countries" variant="outlined" density="comfortable" hide-details="auto" />
        </div>
        <div class="mb-item__pair">
          <v-text-field v-model="form.phone" label="Phone (optional)" type="tel" autocomplete="tel" variant="outlined" density="comfortable" hide-details="auto" />
          <v-text-field v-model="form.email" label="Email (optional)" type="email" autocomplete="email" variant="outlined" density="comfortable" hide-details="auto" />
        </div>
      </template>

      <p v-if="missing && !error" class="mb-item__missing" aria-live="polite">{{ missing }}</p>
      <p v-if="error" class="mb-item__error" role="alert">{{ error }}</p>
    </div>
    <template #actions>
      <div class="mb-item__actions">
        <MercbotPill @click="kind = ''">Cancel</MercbotPill>
        <MercbotPill v-pending="saving" type="submit" tone="dark" :disabled="!valid">{{ saving ? "Saving…" : saveWords }}</MercbotPill>
      </div>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
/* A New item form's fields, in the dialog frame's body (docs/ui-style.md, section 6). */
.mb-item__fields {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mb-item__optional {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-item__pair {
  display: flex;
  gap: 10px;
}

.mb-item__pair > * {
  flex: 1;
  min-width: 0;
}

/* A short value (a card's expiry) beside a longer one. */
.mb-item__pair > .mb-item__short {
  flex: 0 0 140px;
}

.mb-item__or {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-item__or::before,
.mb-item__or::after {
  content: "";
  flex: 1;
  height: 1px;
  background: rgb(var(--v-theme-outline-variant));
}

.mb-item__link {
  align-self: flex-start;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  color: rgb(var(--v-theme-link));
  cursor: pointer;
}

.mb-item__link:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-item__note {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-item__missing {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-item__error {
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-error));
}

.mb-item__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

/* Two fields side by side, one under the other on a phone. */
@media (max-width: 599px) {
  .mb-item__pair {
    flex-direction: column;
  }

  .mb-item__pair > .mb-item__short {
    flex-basis: auto;
  }
}
</style>
