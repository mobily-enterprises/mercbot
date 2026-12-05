<script setup>
import { computed, ref, useId } from "vue";
import { vaultName } from "./accountApi.js";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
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
        <v-text-field v-model="code" label="Code" autocomplete="one-time-code" inputmode="numeric" autofocus variant="outlined" density="comfortable" hide-details="auto" />
      </template>
      <template v-else>
        <v-text-field v-model="username" label="Username or email" autocomplete="username" autofocus variant="outlined" density="comfortable" hide-details="auto" />
        <v-text-field v-model="password" label="Password" :type="reveal ? 'text' : 'password'" autocomplete="current-password" variant="outlined" density="comfortable" hide-details="auto">
          <template #append-inner>
            <MercbotIconButton :icon="reveal ? '$visibilityOff' : '$visibility'" :label="reveal ? 'Hide password' : 'Show password'" tone="bare" size="small" @click="reveal = !reveal" />
          </template>
        </v-text-field>
        <v-checkbox class="mb-checkbox" v-if="canSave" v-model="save" :label="`Save securely to ${vaultName(homeName)}`" color="link" density="compact" hide-details />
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
