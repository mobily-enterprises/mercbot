<script setup>
import { computed, reactive, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { saidByServer } from "./accountApi.js";
import { keyChoices, linksOnly as onlyLinks } from "./appsCatalogue.js";
import MercbotConnectShared from "./MercbotConnectShared.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotSetupGuideDialog from "./MercbotSetupGuideDialog.vue";
import { pluginsApi } from "./pluginsApi.js";

// An app's API credentials, entered by an owner or admin of the home (D-93): the fields its plugin.json declares, checked
// with the app before anything is saved, once: Save is pending (v-pending) while the app is asked. The app's page for
// making them opens from here once its address is typed. An app whose plugin.json has `setup` shows each provider's steps
// in a dialog ("How to set it up"), and one with `test` a Test button: what is typed, tried with the app step by step
// (an Email account signs in to read and to send, sends a test message and looks for it), nothing saved.
// A field with `choices` (whose key a key is, D-290) is picked, not typed: the first choice the person may pick is
// chosen to begin with, and one for the home's owners and admins only isn't offered to anyone else. A `secret` field is
// hidden as a password is; a `"kind": "link"` field (a calendar feed's link) is a web address the person sees as typed,
// and a form of links alone saves with "Save link". The server seals every value whichever the field. Over its buttons it
// says whose the account will be (D-111, MercbotConnectShared), but for a person's own app (D-288), whose key choice says.
const props = defineProps({
  plugin: { type: Object, required: true },
  account: { type: Object, required: true },
  managesHome: { type: Boolean, default: false },
  homeName: { type: String, default: "this home" }
});
const emit = defineEmits(["saved", "cancel"]);

const choicesOf = (field) => keyChoices(field, props.managesHome);
const values = reactive(Object.fromEntries(props.plugin.credentials.fields.map((field) => [field.id, field.choices ? choicesOf(field)[0]?.value || "" : ""])));
const saving = ref(false);
const problem = ref("");
const guideOpen = ref(false);
const testing = ref(false);
const tested = ref(null);
/**
 * The domain a typed value names: an email address's (an Email account's address, a CalDAV or CardDAV username), else
 * a server's or a link's host (caldav.icloud.com, webcal://…), or "".
 * @param {unknown} value
 */
function placeOf(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return { domain: "", path: "" };
  if (/^[^@\s/]+@[^@\s/]+$/u.test(text)) return { domain: text.split("@")[1], path: "" };
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//u.test(text) ? text : `https://${text}`);
    return { domain: url.hostname, path: url.pathname };
  } catch {
    return { domain: "", path: "" };
  }
}
// The setup guide's provider for what's typed, field by field in the form's order: the first whose domain is one of a
// provider's, or a host within one (caldav.fastmail.com is Fastmail's), or whose server path is one of a provider's
// (any host's /remote.php/dav is a Nextcloud).
const guess = computed(() => {
  const setup = props.plugin.credentials.setup || [];
  for (const field of props.plugin.credentials.fields) {
    const { domain, path } = placeOf(values[field.id]);
    const found = domain && setup.find((provider) =>
      provider.domains?.some((name) => domain === name || domain.endsWith(`.${name}`)) ||
      provider.paths?.some((start) => path === start || path.startsWith(`${start}/`)));
    if (found) return found.id;
  }
  return "";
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
const linksOnly = onlyLinks(props.plugin);
const filled = computed(() => props.plugin.credentials.fields.every((field) => field.optional || String(values[field.id]).trim()));
// The app's own page for making credentials, at the address typed: one DNS label only.
const page = computed(() => {
  const link = props.plugin.credentials.page;
  const tenant = String(values.tenant || "").trim().toLowerCase();
  return link && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(tenant) ? { label: link.label, url: link.url.replace("{tenant}", tenant) } : null;
});

// A test's results are for the values it tried: a value changed since clears them, and drops the answer of a test still
// running, so they never speak for others.
let typed = 0;
watch(values, () => {
  typed += 1;
  tested.value = null;
}, { flush: "sync" });
/** Save waits while a test runs (a save then would be refused for a moment, and look as though nothing happened). */
const saveHeld = computed(() => !filled.value || testing.value);
/** A step's outcome in words, which a screen reader reads in the step's item (its icon is only a picture). */
const stepWords = (step) => `${step.ok ? "Done" : "Failed"}: ${step.words}`;

async function test() {
  if (testing.value || saving.value) return;
  testing.value = true;
  problem.value = "";
  tested.value = null;
  const tried = typed;
  try {
    const answer = await pluginsApi.testCredentials(props.account.id, { ...values });
    if (tried === typed) tested.value = answer;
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
    <template v-for="field in shownFields" :key="field.id">
      <v-radio-group
        v-if="field.choices"
        v-model="values[field.id]"
        class="mb-credentials__field"
        :label="field.label"
        :hint="field.hint || undefined"
        :persistent-hint="Boolean(field.hint)"
        density="comfortable" hide-details="auto"
      >
        <v-radio v-for="choice in choicesOf(field)" :key="choice.value" :label="choice.label" :value="choice.value" />
      </v-radio-group>
      <v-text-field
        v-else
        v-model="values[field.id]"
        class="mb-credentials__field"
        :label="field.optional ? `${field.label} (optional)` : field.label"
        :type="field.secret ? 'password' : field.kind === 'link' ? 'url' : 'text'"
        :maxlength="field.maxLength || 500"
        :autocomplete="field.secret ? 'new-password' : 'off'"
        spellcheck="false"
        :prefix="field.prefix || undefined"
        :suffix="field.suffix || undefined"
        :hint="field.hint || undefined"
        :persistent-hint="Boolean(field.hint)"
        variant="outlined" density="comfortable" hide-details="auto"
      />
    </template>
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
        <li v-for="step in tested.steps" :key="step.id" :class="{ 'mb-credentials__tested--failed': !step.ok }">
          <v-icon :icon="step.ok ? '$checkCircleFilled' : '$errorFilled'" size="18" />
          <span class="d-sr-only">{{ stepWords(step) }}</span>
          <span aria-hidden="true">{{ step.words }}</span>
        </li>
      </ul>
    </div>
    <MercbotConnectShared v-if="!plugin.personal" :plugin="plugin" :home-name="homeName" />
    <div class="mb-credentials__actions">
      <!-- Cancel, then the form's other button, then its main one (docs/ui-style.md). -->
      <MercbotPill class="mb-credentials__pill" :disabled="saving" @click="emit('cancel')">Cancel</MercbotPill>
      <MercbotPill v-if="plugin.credentials.test" v-pending="testing" class="mb-credentials__pill" :disabled="!filled || saving" @click="test">
        {{ testing ? "Testing…" : "Test" }}
      </MercbotPill>
      <MercbotPill v-pending="saving" type="submit" tone="dark" class="mb-credentials__pill" :disabled="saveHeld">
        {{ saving ? "Checking with " + plugin.name + "…" : linksOnly ? "Save link" : "Save credentials" }}
      </MercbotPill>
    </div>
    <MercbotSetupGuideDialog v-if="plugin.credentials.setup" :open="guideOpen" :plugin="plugin" :guess="guess" @close="guideOpen = false" />
  </form>
</template>

<style scoped src="./MercbotCredentials.css"></style>
