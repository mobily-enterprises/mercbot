<script setup>
import { computed, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { vaultProblem } from "@local/account/shared/vault";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotVaultPhoto from "./MercbotVaultPhoto.vue";
import { saidByServer } from "./accountApi.js";
import { saveVaultItem } from "./vaultSave.js";

// A Vault item's dialog (D-17, D-263), in Mercbot's dialog frame (MercbotDialogFrame, which gives the focus back as it
// closes): a new login, card, secret or contact info, or one changed in place (`item`), by the home's owners and admins.
// Settings → Vault and a chat's Vault card open it. It saves only when its required fields are filled in, by the rules
// the server checks (shared/vault.js). Changing an item, its hidden fields start empty and are kept when left so: only
// what's typed replaces them. `submit` saves another way (a Vault card adds through its chat, botCards.js).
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

watch(kind, (value) => {
  if (!value) return;
  shownKind.value = value;
  const plain = props.item ? { ...props.item.data, secret: undefined } : props.preset;
  form.value = Object.fromEntries(Object.keys(EMPTY[value]).map((field) => [field, String(plain?.[field] ?? "")]));
  if (value === "card" && props.item) form.value.number = "";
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
    :width="shownKind === 'contact' ? 520 : 420"
    form="mb-item"
    scrim="scrim"
    :opacity="0.5"
    @close="kind = ''"
    @submit="save"
  >
    <div class="mb-item__fields">
      <template v-if="shownKind === 'login'">
        <label class="mb-item__field"><span class="mb-item__name">Website</span>
          <span class="mb-item__input"><v-icon icon="$key" size="14" /><input v-model="form.website" placeholder="example.com" required></span>
        </label>
        <label class="mb-item__field"><span class="mb-item__name">Username or email <span class="mb-item__optional">(optional)</span></span><input v-model="form.username" class="mb-item__plain"></label>
        <label class="mb-item__field"><span class="mb-item__name">Password</span><input v-model="form.password" class="mb-item__plain" type="password" autocomplete="new-password" :placeholder="keptHint" :required="!editing"></label>
        <label class="mb-item__field"><span class="mb-item__name">Notes <span class="mb-item__optional">(optional)</span></span><textarea v-model="form.notes" class="mb-item__plain" rows="2" :placeholder="keptHint" /></label>
        <p class="mb-item__note">Your bots can use this login to sign in for you.</p>
      </template>

      <template v-else-if="shownKind === 'secret'">
        <label class="mb-item__field"><span class="mb-item__name">Name</span><input v-model="form.name" class="mb-item__plain" placeholder="Office Wi-Fi" required></label>
        <label class="mb-item__field"><span class="mb-item__name">Value</span>
          <span class="mb-item__input">
            <input v-model="form.value" :type="showHidden ? 'text' : 'password'" autocomplete="off" :placeholder="keptHint" :required="!editing">
            <button type="button" class="mb-item__eye" :aria-label="showHidden ? 'Hide the value' : 'Show the value'" @click="showHidden = !showHidden"><v-icon :icon="showHidden ? '$visibilityOff' : '$visibility'" size="14" /></button>
          </span>
        </label>
        <label class="mb-item__field"><span class="mb-item__name">Notes <span class="mb-item__optional">(optional)</span></span><textarea v-model="form.notes" class="mb-item__plain" rows="2" :placeholder="keptHint" /></label>
        <p class="mb-item__note">Everyone in the home can see it. Your bots never do.</p>
      </template>

      <template v-else-if="shownKind === 'card'">
        <p class="mb-item__note">Type the card's details: cards aren't read from photos, so a card's number never goes to an AI.</p>
        <label class="mb-item__field"><span class="mb-item__name">Card number</span><input v-model="form.number" class="mb-item__plain" inputmode="numeric" autocomplete="cc-number" :placeholder="keptHint"></label>
        <div class="mb-item__pair">
          <label class="mb-item__field"><span class="mb-item__name">Expiry</span><input v-model="form.expiry" class="mb-item__plain" placeholder="MM/YY" autocomplete="cc-exp"></label>
          <label class="mb-item__field"><span class="mb-item__name">Security code <span class="mb-item__optional">(optional)</span></span>
            <span class="mb-item__input">
              <input v-model="form.code" :type="showHidden ? 'text' : 'password'" inputmode="numeric" autocomplete="cc-csc" :placeholder="keptHint">
              <button type="button" class="mb-item__eye" :aria-label="showHidden ? 'Hide the code' : 'Show the code'" @click="showHidden = !showHidden"><v-icon :icon="showHidden ? '$visibilityOff' : '$visibility'" size="14" /></button>
            </span>
          </label>
        </div>
        <div class="mb-item__pair">
          <label class="mb-item__field"><span class="mb-item__name">Name on card <span class="mb-item__optional">(optional)</span></span><input v-model="form.name" class="mb-item__plain" autocomplete="cc-name"></label>
          <label class="mb-item__field"><span class="mb-item__name">Nickname <span class="mb-item__optional">(optional)</span></span><input v-model="form.nickname" class="mb-item__plain"></label>
        </div>
        <button v-if="!billing && !editing" type="button" class="mb-item__link" @click="billing = true">+ Add a billing address <span class="mb-item__optional">(optional)</span></button>
        <label v-else class="mb-item__field">Billing address <span class="mb-item__optional">(optional)</span><textarea v-model="form.billing" class="mb-item__plain" rows="2" :placeholder="keptHint" /></label>
        <p class="mb-item__note">Your bots never see the card number.</p>
      </template>

      <template v-else-if="shownKind === 'contact'">
        <template v-if="!editing">
          <MercbotVaultPhoto @read="fillContact" />
          <p class="mb-item__or"><span>or enter it</span></p>
          <p v-if="fromPhoto" class="mb-item__note" role="status">Filled in from the photo. Check each detail before saving.</p>
        </template>
        <div class="mb-item__pair">
          <label class="mb-item__field"><span class="mb-item__name">Label <span class="mb-item__optional">(optional)</span></span><input v-model="form.label" class="mb-item__plain" placeholder="Home"></label>
          <label class="mb-item__field"><span class="mb-item__name">Full name</span><input v-model="form.fullName" class="mb-item__plain" autocomplete="name"></label>
        </div>
        <label class="mb-item__field"><span class="mb-item__name">Address</span><input v-model="form.address" class="mb-item__plain" autocomplete="address-line1"></label>
        <label class="mb-item__field"><span class="mb-item__name">Address line 2 <span class="mb-item__optional">(optional)</span></span><input v-model="form.address2" class="mb-item__plain" autocomplete="address-line2"></label>
        <div class="mb-item__pair">
          <label class="mb-item__field"><span class="mb-item__name">City</span><input v-model="form.city" class="mb-item__plain" autocomplete="address-level2"></label>
          <label class="mb-item__field"><span class="mb-item__name">State or region <span class="mb-item__optional">(optional)</span></span><input v-model="form.region" class="mb-item__plain" autocomplete="address-level1"></label>
        </div>
        <div class="mb-item__pair">
          <label class="mb-item__field"><span class="mb-item__name">Postal code</span><input v-model="form.postalCode" class="mb-item__plain" autocomplete="postal-code"></label>
          <label class="mb-item__field"><span class="mb-item__name">Country</span>
            <select v-model="form.country" class="mb-item__plain">
              <option value="">Choose…</option>
              <option v-for="country in countries" :key="country" :value="country">{{ country }}</option>
            </select>
          </label>
        </div>
        <div class="mb-item__pair">
          <label class="mb-item__field"><span class="mb-item__name">Phone <span class="mb-item__optional">(optional)</span></span><input v-model="form.phone" class="mb-item__plain" type="tel" autocomplete="tel"></label>
          <label class="mb-item__field"><span class="mb-item__name">Email <span class="mb-item__optional">(optional)</span></span><input v-model="form.email" class="mb-item__plain" type="email" autocomplete="email"></label>
        </div>
      </template>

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

.mb-item__eye {
  display: inline-flex;
  border: 0;
  background: transparent;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
}

.mb-item__field {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  font-size: 13px;
}

.mb-item__name {
  white-space: nowrap;
}

.mb-item__optional {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-item__plain,
.mb-item__input {
  height: 34px;
  padding: 0 10px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 8px;
  background: transparent;
  font: inherit;
  font-size: 14px;
  color: inherit;
  outline: none;
}

.mb-item__plain:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

textarea.mb-item__plain {
  height: auto;
  padding: 8px 10px;
  resize: vertical;
}

.mb-item__input {
  display: flex;
  align-items: center;
  gap: 6px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-item__input input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 14px;
  color: rgb(var(--v-theme-on-surface));
  outline: none;
}

/* A field with an icon or a button in it: the ring goes round the whole box. */
.mb-item__input:focus-within {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-item__pair {
  display: flex;
  gap: 10px;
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

.mb-item__note {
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

.mb-item__eye:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

/* Two fields side by side, one under the other on a phone. */
@media (max-width: 599px) {
  .mb-item__pair {
    flex-direction: column;
  }
}
</style>
