<script setup>
import { computed, onMounted, ref } from "vue";
import { appsApi, errorText } from "./appsApi.js";
import { readApps } from "./usePinnedApps.js";
import { useOpenApp } from "./useOpenApps.js";
import { chatsApi } from "../mercbot/chatsApi.js";

// The Builder saved an app draft (D-35): the person previews it on practice data (D-71) and
// decides. Publish acts as the person who clicks it, in any chat; published, the card leads on to the app, live. Opened
// again later, a card whose draft is no longer the app's says it was published or replaced.
// `chatId`: the chat the card is in, told of a publish so a chat making an app asks whether the person is done (D-324).
const props = defineProps({ message: { type: Object, required: true }, chatId: { type: [String, Number], default: null } });
// Preview opens the draft the one way an app opens (D-202): on its own screen, its icon in the bar.
const openApp = useOpenApp();
const body = computed(() => props.message.body || {});
const state = ref("draft");
const published = ref(null);
const problem = ref("");

// The app as published: at its own address, never at the draft's preview it may have had open (the draft is no more).
const openLive = () => openApp({ slug: body.value.slug, name: body.value.name || body.value.slug }, `/apps/${body.value.slug}`);

// The card names the draft it was made for (`versionId`); once the app's draft is another or none, that one was
// published or replaced. The home's apps are read as the card is shown, once for every card shown at the same moment (a
// chat can hold many). A template's card names no version, and an app not found or a read that fails leaves the card as
// it is: Publish then says what the server says.
async function checkDraft() {
  if (!body.value.versionId) return;
  try {
    const app = (await readApps().answer).apps.find((each) => each.slug === body.value.slug);
    if (app && state.value === "draft" && String(app.draftVersionId ?? "") !== String(body.value.versionId)) state.value = "gone";
  } catch {
    // Left as it is.
  }
}
onMounted(checkDraft);

async function publish() {
  state.value = "publishing";
  problem.value = "";
  try {
    published.value = (await appsApi.publish(body.value.slug)).number;
    state.value = "published";
    // The question is a nicety: the app is published whatever it says.
    if (props.chatId != null) chatsApi.appPublished(props.chatId).catch(() => {});
  } catch (error) {
    // No draft to publish (409 apps_draft_missing): someone published or replaced it meanwhile.
    if (error?.code === "apps_draft_missing") state.value = "gone";
    else {
      problem.value = errorText(error, "Publishing didn't work.");
      state.value = "draft";
    }
  }
}
</script>

<template>
  <section class="mb-app-draft" :aria-label="`Draft of ${body.name}`">
    <div class="text-on-surface-variant">App draft · {{ body.name }}</div>
    <div class="my-1">{{ body.summary }}</div>
    <template v-if="state === 'published'">
      <div>Published as version {{ published }}.</div>
      <v-btn color="primary" variant="tonal" size="small" class="mt-2" @click="openLive">Open {{ body.name || body.slug }}</v-btn>
    </template>
    <div v-else-if="state === 'gone'" class="text-on-surface-variant">This draft has been published or replaced.</div>
    <template v-else>
      <div class="text-on-surface-variant">Try it in Preview on practice data, then press Publish to start using it.</div>
      <div class="d-flex flex-wrap ga-2 mt-2">
        <v-btn variant="tonal" size="small" @click="openApp({ slug: body.slug, name: body.name || body.slug }, `/apps/${body.slug}?version=draft`)">Preview</v-btn>
        <v-btn color="primary" variant="flat" size="small" :disabled="state === 'publishing'" @click="publish">{{ state === "publishing" ? "Publishing…" : "Publish" }}</v-btn>
      </div>
    </template>
    <div v-if="problem" class="text-error mt-1">{{ problem }}</div>
  </section>
</template>

<style scoped>
.mb-app-draft {
  max-width: 420px;
  padding: 12px 16px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
}
</style>
