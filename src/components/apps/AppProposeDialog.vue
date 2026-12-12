<script setup>
import { computed, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { appsApi, errorText } from "./appsApi.js";
import MercbotDialogFrame from "../mercbot/MercbotDialogFrame.vue";
import MercbotPill from "../mercbot/MercbotPill.vue";

// Proposing an app to BotApps (D-300), from its details, for the home's owners and admins: what it is (an improved
// version of a ready-made app, or a new one), what it does or what changed (required, 20 to 4000 characters, as the
// server holds it), and exactly what would go, read once as it opens. Sent, it says where to follow it; problems the
// repository's check finds are listed in place with Ask the Builder; any other refusal is said in place in the server's
// words.
const props = defineProps({
  // The app: { slug, name, templateKey }, or null while closed.
  app: { type: Object, default: null }
});
// `proposed`: it was sent ({ url, at }); `ask`: the Builder is asked about what stops it (AppDetailsPanel's `ask`).
const emit = defineEmits(["close", "proposed", "ask"]);

const LEAST = 20;
const MOST = 4000;
const description = ref("");
// Whether Send was pressed, so a short description is refused only once it was.
const tried = ref(false);
const sending = ref(false);
// The server's answers: what it refused the description for, the problems that stop it, any other refusal, and where
// the sent proposal is.
const refusedDescription = ref("");
const problems = ref([]);
const refusal = ref("");
const sent = ref(null);
// What would be sent ({ template, kind, improves }), read once each time it opens; `previewProblem` if it couldn't be.
const preview = ref(null);
const previewProblem = ref("");
const showSent = ref(false);

watch(() => props.app?.slug, (slug) => {
  description.value = "";
  tried.value = false;
  refusedDescription.value = "";
  problems.value = [];
  refusal.value = "";
  sent.value = null;
  preview.value = null;
  previewProblem.value = "";
  showSent.value = false;
  if (slug) readPreview();
}, { immediate: true });

/** Reads what would be sent, as it opens and on Try again; an answer for an app no longer open is dropped. */
async function readPreview() {
  const { slug } = props.app;
  previewProblem.value = "";
  try {
    const answer = await appsApi.proposalPreview(slug);
    if (props.app?.slug === slug) preview.value = answer;
  } catch (error) {
    if (props.app?.slug === slug) previewProblem.value = errorText(error, "What would be sent couldn't be read.");
  }
}

const said = computed(() => description.value.trim());
const descriptionProblem = computed(() => {
  if (said.value.length > MOST) return `Say what the app does or what you changed in at most ${MOST} characters.`;
  if (tried.value && said.value.length < LEAST) return "Say what the app does or what you changed, in at least a sentence.";
  return refusedDescription.value;
});
// What it is: the preview's when it's in, else from the app's own template; an improvement names its template by the
// preview's name, never by its key.
const kindLine = computed(() => {
  const improves = preview.value ? preview.value.improves : props.app?.templateKey;
  if (!improves) return "A new ready-made app";
  return `An improved version of ${preview.value?.template?.name || "a ready-made app"}`;
});
const previewText = computed(() => (preview.value ? JSON.stringify(preview.value.template, null, 2) : ""));
const inWords = ({ where, message }) => (where === "the app" ? message : `${where}: ${message}`);

async function send() {
  if (sending.value || sent.value) return;
  tried.value = true;
  refusedDescription.value = "";
  if (said.value.length < LEAST || said.value.length > MOST) return;
  sending.value = true;
  problems.value = [];
  refusal.value = "";
  try {
    const answer = await appsApi.proposeApp(props.app.slug, said.value);
    sent.value = answer;
    // A copy outside production only logs it (D-300): there's no link, and the details row stays as it was.
    if (!answer.logged) emit("proposed", { url: answer.url, at: new Date().toISOString() });
  } catch (error) {
    // JSKIT's client puts the server's `code` and `params` on the error it throws.
    const code = error?.code;
    if (code === "apps_propose_description") refusedDescription.value = errorText(error, "");
    else if (code === "apps_propose_problems" && Array.isArray(error.params?.problems)) problems.value = error.params.problems;
    else refusal.value = errorText(error, "The proposal couldn't be sent. Try again.");
  } finally {
    sending.value = false;
  }
}

function askBuilder() {
  emit("ask", `what stops proposing it to BotApps: ${problems.value.map((found) => inWords(found).replace(/\.$/u, "")).join("; ")}. `);
}
</script>

<template>
  <MercbotDialogFrame :open="Boolean(app)" :title="`Propose ${app?.name || ''}`" :width="560" :frame="{ 'data-testid': 'app-propose-dialog' }" @close="emit('close')">
    <template v-if="app">
      <p class="app-propose__kind" data-testid="app-propose-kind">{{ kindLine }}</p>
      <p v-if="sent?.logged" class="app-propose__sent" role="status" data-testid="app-propose-sent">
        Logged, not sent: this copy of Mercbot sends proposals only in production.
      </p>
      <p v-else-if="sent" class="app-propose__sent" role="status" data-testid="app-propose-sent">
        Sent. You can follow it on GitHub.
        <a :href="sent.url" target="_blank" rel="noopener">See it on GitHub</a>
      </p>
      <template v-else>
        <v-textarea
          v-model="description"
          label="What it does, or what you changed"
          variant="outlined"
          rows="4"
          auto-grow
          :counter="MOST"
          :error-messages="descriptionProblem"
          autofocus
        />
        <p class="app-propose__note">Only the app's design goes: its screens, tables, scripts and their tests. None of your records.</p>
        <v-alert v-if="problems.length" type="warning" variant="tonal" density="compact" class="mb-3" data-testid="app-propose-problems">
          <div>This app can't be proposed yet:</div>
          <ul class="app-propose__problems">
            <li v-for="(found, at) in problems" :key="at">{{ inWords(found) }}</li>
          </ul>
          <v-btn variant="text" size="small" class="ml-n2" @click="askBuilder">Ask the Builder to fix it</v-btn>
        </v-alert>
        <v-alert v-if="refusal" type="error" variant="tonal" density="compact" class="mb-3" data-testid="app-propose-refusal">{{ refusal }}</v-alert>
      </template>
      <v-btn
        variant="text"
        size="small"
        class="ml-n2"
        :append-icon="showSent ? '$collapse' : '$expand'"
        :aria-expanded="showSent ? 'true' : 'false'"
        aria-controls="app-propose-preview"
        @click="showSent = !showSent"
      >
        See exactly what's sent
      </v-btn>
      <div v-show="showSent" id="app-propose-preview" class="mt-2">
        <v-alert v-if="previewProblem" type="error" variant="tonal" density="compact">
          {{ previewProblem }}
          <template #append><v-btn variant="text" size="small" @click="readPreview">Try again</v-btn></template>
        </v-alert>
        <v-skeleton-loader v-else-if="!preview" type="paragraph" />
        <pre v-else class="app-propose__json" data-testid="app-propose-preview" tabindex="0" role="region" aria-label="What's sent">{{ previewText }}</pre>
      </div>
    </template>
    <template #actions>
      <MercbotPill v-if="sent" tone="dark" @click="emit('close')">Done</MercbotPill>
      <template v-else>
        <MercbotPill @click="emit('close')">Cancel</MercbotPill>
        <MercbotPill v-pending="sending" tone="dark" @click="send">{{ sending ? "Sending…" : "Send" }}</MercbotPill>
      </template>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.app-propose__kind {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-propose__sent {
  margin: 0 0 12px;
}
.app-propose__note {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-propose__problems {
  margin: 4px 0;
  padding-inline-start: 20px;
}
/* The export as JSON: monospace, inside its own box, scrolling rather than growing the dialog. */
.app-propose__json {
  margin: 0;
  max-height: 320px;
  overflow: auto;
  padding: 8px 12px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-variant));
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 16px;
  white-space: pre;
}
.app-propose__json:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
</style>
