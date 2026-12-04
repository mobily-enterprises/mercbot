<script setup>
import { computed, reactive, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { saidByServer } from "./accountApi.js";
import MercbotPill from "./MercbotPill.vue";
import MercbotSetupGuideDialog from "./MercbotSetupGuideDialog.vue";
import { pluginsApi } from "./pluginsApi.js";

// An app's API credentials, entered by an owner or admin of the home (D-93): the fields its plugin.json declares, checked
// with the app before anything is saved, once: Save is pending (v-pending) while the app is asked. The app's page for
// making them opens from here once its address is typed. An app whose plugin.json has `setup` shows each provider's steps
// in a dialog ("How to set it up"), and one with `test` a Test button: what is typed, tried with the app step by step
// (an Email account signs in to read and to send, sends a test message and looks for it), nothing saved.
const props = defineProps({
  plugin: { type: Object, required: true },
  account: { type: Object, required: true }
});
const emit = defineEmits(["saved", "cancel"]);

const values = reactive(Object.fromEntries(props.plugin.credentials.fields.map((field) => [field.id, ""])));
const saving = ref(false);
const problem = ref("");
const guideOpen = ref(false);
const testing = ref(false);
const tested = ref(null);
// The setup guide's provider for the address typed, by its domain.
const guess = computed(() => {
  const domain = String(values.address || "").trim().toLowerCase().split("@")[1] || "";
  return props.plugin.credentials.setup?.find((provider) => provider.domains?.includes(domain))?.id || "";
});
// Fields marked `advanced` (an Email account's name and servers) wait behind More options, folded so the form stays
// short, which opens by itself once an address is typed whose provider's servers aren't filled in.
const serversOpen = ref(false);
const serversNeeded = computed(() => {
  if (!/@[^@.]+\.[^@]+$/u.test(String(values.address || "").trim())) return false;
  return !props.plugin.credentials.setup?.find((provider) => provider.id === guess.value)?.filled;
});
const shownFields = computed(() => props.plugin.credentials.fields.filter((field) => !field.advanced || serversOpen.value || serversNeeded.value));
const hasAdvanced = computed(() => props.plugin.credentials.fields.some((field) => field.advanced));
const filled = computed(() => props.plugin.credentials.fields.every((field) => field.optional || String(values[field.id]).trim()));
// The app's own page for making credentials, at the address typed: one DNS label only.
const page = computed(() => {
  const link = props.plugin.credentials.page;
  const tenant = String(values.tenant || "").trim().toLowerCase();
  return link && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(tenant) ? { label: link.label, url: link.url.replace("{tenant}", tenant) } : null;
});

// A test's results are for the values it tried: a value changed since clears them, so they never speak for others.
watch(values, () => {
  tested.value = null;
});
/** Save waits while a test runs (a save then would be refused for a moment, and look as though nothing happened). */
const saveHeld = computed(() => !filled.value || testing.value);
/** A step's outcome in words, which a screen reader says too (its icon is only a picture). */
const stepWords = (step) => `${step.ok ? "Done" : "Failed"}: ${step.words}`;

async function test() {
  if (testing.value || saving.value) return;
  testing.value = true;
  problem.value = "";
  tested.value = null;
  try {
    tested.value = await pluginsApi.testCredentials(props.account.id, { ...values });
  } catch (error) {
    problem.value = saidByServer(error, "The test didn't run. Check the values and try again.");
  } finally {
    testing.value = false;
  }
}

async function save() {
  if (saving.value || testing.value) return;
  saving.value = true;
  problem.value = "";
  try {
    emit("saved", await pluginsApi.enterCredentials(props.account.id, { ...values }));
  } catch (error) {
    problem.value = saidByServer(error, "That didn't work. Check the values and try again.");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form class="mb-credentials" :aria-label="`${plugin.name} API credentials`" @submit.prevent="save">
    <p class="mb-credentials__help">{{ plugin.credentials.help }}</p>
    <MercbotPill v-if="plugin.credentials.setup" class="mb-credentials__guide" @click="guideOpen = true">
      <v-icon icon="$help" size="16" />
      How to set it up
    </MercbotPill>
    <label v-for="field in shownFields" :key="field.id" class="mb-credentials__field">
      <span class="mb-credentials__label">{{ field.label }}<template v-if="field.optional"> (optional)</template></span>
      <span class="mb-credentials__input">
        <span v-if="field.prefix" class="mb-credentials__affix">{{ field.prefix }}</span>
        <input
          v-model="values[field.id]"
          :type="field.secret ? 'password' : 'text'"
          :maxlength="field.maxLength || 500"
          :autocomplete="field.secret ? 'new-password' : 'off'"
          spellcheck="false"
        >
        <span v-if="field.suffix" class="mb-credentials__affix">{{ field.suffix }}</span>
      </span>
      <span v-if="field.hint" class="mb-credentials__hint">{{ field.hint }}</span>
    </label>
    <MercbotPill
      v-if="hasAdvanced && !serversNeeded"
      class="mb-credentials__guide"
      :aria-expanded="serversOpen"
      @click="serversOpen = !serversOpen"
    >
      <v-icon :icon="serversOpen ? '$collapse' : '$expand'" size="16" />
      More options
    </MercbotPill>
    <a v-if="page" class="mb-credentials__page" :href="page.url" target="_blank" rel="noopener">{{ page.label }}</a>
    <span v-if="problem" class="mb-credentials__problem" role="alert">{{ problem }}</span>
    <div aria-live="polite">
      <ul v-if="tested" class="mb-credentials__tested" aria-label="Test results">
        <li v-for="step in tested.steps" :key="step.id" :class="{ 'mb-credentials__tested--failed': !step.ok }" :aria-label="stepWords(step)">
          <v-icon :icon="step.ok ? '$checkCircleFilled' : '$errorFilled'" size="18" />
          <span aria-hidden="true">{{ step.words }}</span>
        </li>
      </ul>
    </div>
    <div class="mb-credentials__actions">
      <MercbotPill v-pending="saving" type="submit" tone="dark" class="mb-credentials__pill" :disabled="saveHeld">
        {{ saving ? "Checking with " + plugin.name + "…" : "Save credentials" }}
      </MercbotPill>
      <MercbotPill v-if="plugin.credentials.test" v-pending="testing" class="mb-credentials__pill" :disabled="!filled || saving" @click="test">
        {{ testing ? "Testing…" : "Test" }}
      </MercbotPill>
      <MercbotPill class="mb-credentials__pill" :disabled="saving" @click="emit('cancel')">Cancel</MercbotPill>
    </div>
    <MercbotSetupGuideDialog v-if="plugin.credentials.setup" :open="guideOpen" :plugin="plugin" :guess="guess" @close="guideOpen = false" />
  </form>
</template>

<style scoped src="./MercbotCredentials.css"></style>
