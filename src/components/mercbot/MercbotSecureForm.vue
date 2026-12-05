<script setup>
import { computed, ref, useId } from "vue";
import { vaultName } from "./accountApi.js";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";

// The secure form: what the person types here goes straight into the bot's page on
// that site, and optionally into their vault; the bot never sees it. Closing it means no.
const props = defineProps({
  site: { type: String, required: true },
  form: { type: String, default: "login" },
  // The home whose vault a login is saved to, and whether the person may save it there: only its owners and admins
  // change the Vault (D-263).
  homeName: { type: String, default: "" },
  canSave: { type: Boolean, default: false }
});
const emit = defineEmits(["submit", "close"]);
// In the shared dialog frame (docs/ui-style.md, section 6), which gives the focus back to what opened it as it closes.
const open = defineModel({ type: Boolean, default: false });
const formId = `mb-secure-${useId()}`;

const username = ref("");
const password = ref("");
const code = ref("");
const reveal = ref(false);
const save = ref(true);
const ready = computed(() => (props.form === "code" ? code.value.trim() : password.value && username.value.trim()));

function submit() {
  if (!ready.value) return;
  emit("submit", props.form === "code"
    ? { code: code.value.trim() }
    : { username: username.value.trim(), password: password.value, save: props.canSave && save.value });
  open.value = false;
}

// The answer goes before the dialog closes: closing it lets go of the card it answers.
function close() {
  emit("close");
  open.value = false;
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="form === 'code' ? `Code for ${site}` : `Sign in to ${site}`" @close="close">
    <form :id="formId" class="mb-secure" @submit.prevent="submit">
      <template v-if="form === 'code'">
        <label class="mb-secure__field">Code<input v-model="code" autocomplete="one-time-code" inputmode="numeric" autofocus></label>
      </template>
      <template v-else>
        <label class="mb-secure__field">Username or email<input v-model="username" autocomplete="username" autofocus></label>
        <label class="mb-secure__field">Password
          <span class="mb-secure__password">
            <input v-model="password" :type="reveal ? 'text' : 'password'" autocomplete="current-password">
            <button type="button" class="mb-secure__eye" :aria-label="reveal ? 'Hide password' : 'Show password'" @click="reveal = !reveal">
              <v-icon :icon="reveal ? '$visibilityOff' : '$visibility'" size="16" />
            </button>
          </span>
        </label>
        <label v-if="canSave" class="mb-secure__check"><input v-model="save" type="checkbox"> Save securely to {{ vaultName(homeName) }}</label>
      </template>
      <p class="mb-secure__note"><v-icon icon="$key" size="16" />Your bot never sees this. It's only filled in on {{ site }}.</p>
    </form>
    <template #actions>
      <MercbotPill @click="close">Close</MercbotPill>
      <MercbotPill type="submit" :form="formId" tone="dark" :disabled="!ready">{{ form === "code" ? "Send code" : "Sign in" }}</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-secure {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mb-secure__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
}

.mb-secure__field input {
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 8px;
  background: transparent;
  font: inherit;
  font-size: 14px;
  color: rgb(var(--v-theme-on-surface));
  outline: none;
}

.mb-secure__field input:focus {
  border-color: rgb(var(--v-theme-outline));
}

.mb-secure__field input:focus-visible,
.mb-secure__eye:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-secure__password {
  position: relative;
  display: block;
}

.mb-secure__password input {
  padding-right: 36px;
}

.mb-secure__eye {
  position: absolute;
  top: 5px;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
}

.mb-secure__check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.mb-secure__check input {
  accent-color: rgb(var(--v-theme-link));
}

.mb-secure__note {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
