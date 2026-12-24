<script setup>
import { computed, inject, onMounted, ref, watch } from "vue";
import { appsApi, errorText } from "./appsApi.js";
import { appsChanged, readApps } from "./usePinnedApps.js";
import { useOpenApp } from "./useOpenApps.js";
import { chatsApi } from "../mercbot/chatsApi.js";
import { announceArrival, publishedDrafts } from "../mercbot/draftArrival.js";
import { NO_PREVIEW, PREVIEW_KEY } from "../mercbot/previewStage.js";

// The Builder saved an app draft (D-35): the person previews it on practice data (D-71) and
// decides. Publish acts as the person who clicks it, in any chat; published, the card leads on to the app, live. Opened
// again later, a card whose draft is no longer the app's says it was published or replaced.
// `chatId`: the chat the card is in, told of a publish so a chat making an app asks whether the person is done (D-324).
// `seated`: whether the person is one of that chat's people. Someone reading a public room without joining it may look
// at the draft but isn't offered Publish there, as telling the chat needs a seat (403 bots_chat_join_first).
const props = defineProps({
  message: { type: Object, required: true },
  chatId: { type: [String, Number], default: null },
  seated: { type: Boolean, default: true }
});
// Preview opens the draft the one way an app opens (D-202): on its own screen, its icon in the bar.
const openApp = useOpenApp();
const body = computed(() => props.message.body || {});
const state = ref("draft");
const published = ref(null);
const problem = ref("");

// Amazing mode (plan item 26, the shell's preview: useDraftPreview.js): a card that has just come sends the draft's
// bubble out of itself into the bubbles (draftArrival.js); Have a look grows the preview out of the card onto the
// stage, where changes are asked for; Publish is the preview's, and the home's owners and admins are then asked whether
// it floats as a bubble for everyone. Classic has no preview given: Preview and Publish as before.
const previews = /** @type {import("../mercbot/previewStage.js").DraftPreview} */ (inject(PREVIEW_KEY, NO_PREVIEW));
const amazing = computed(() => previews.on.value);
const root = ref(null);
const haveALook = () => previews.look(props.message, props.chatId, root.value);
// Its bubble is drawn once the home's apps are read again, with the new draft among them.
function sendBubble() {
  if (amazing.value && state.value === "draft" && announceArrival(props.message, root.value)) appsChanged();
}
onMounted(sendBubble);
// Published from the preview (or another card of the same draft): this card says so too.
watch(() => publishedDrafts[body.value.slug], (done) => {
  if (!done || !amazing.value || state.value === "published") return;
  published.value = done.number;
  state.value = "published";
});
const pin = ref(null);
const pinning = ref(false);
async function keepIt() {
  pinning.value = true;
  try {
    await previews.keepAsBubble(pin.value);
    pin.value = null;
  } catch (error) {
    problem.value = errorText(error, "It couldn't be kept as a bubble. Try again.");
  } finally {
    pinning.value = false;
  }
}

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
  if (!props.seated) return;
  state.value = "publishing";
  problem.value = "";
  try {
    if (amazing.value) {
      published.value = await previews.publish(body.value.slug, props.chatId);
      state.value = "published";
      pin.value = await previews.pinAsked(body.value.slug);
      return;
    }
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
  <section ref="root" class="mb-app-draft" :aria-label="`Draft of ${body.name}`" :data-draft-card="body.slug">
    <div class="text-on-surface-variant">App draft · {{ body.name }}</div>
    <div class="my-1">{{ body.summary }}</div>
    <template v-if="state === 'published'">
      <div>Published as version {{ published }}.</div>
      <v-btn color="primary" variant="tonal" size="small" class="mt-2" @click="openLive">Open {{ body.name || body.slug }}</v-btn>
      <div v-if="pin" class="d-flex flex-wrap align-center ga-2 mt-2" role="group" aria-label="Keep it as a bubble">
        <span>Keep it as a bubble for everyone?</span>
        <v-btn variant="tonal" size="small" :disabled="pinning" @click="keepIt">Yes</v-btn>
        <v-btn variant="text" size="small" @click="pin = null">Not now</v-btn>
      </div>
    </template>
    <div v-else-if="state === 'gone'" class="text-on-surface-variant">This draft has been published or replaced.</div>
    <template v-else>
      <div v-if="!seated" class="text-on-surface-variant" data-draft-join-first>
        {{ amazing ? "Have a look on practice data." : "Try it in Preview on practice data." }} Join this room to publish it from here.
      </div>
      <div v-else-if="amazing" class="text-on-surface-variant">Have a look on practice data, ask for changes there, then press Publish to start using it.</div>
      <div v-else class="text-on-surface-variant">Try it in Preview on practice data, then press Publish to start using it.</div>
      <div class="d-flex flex-wrap ga-2 mt-2">
        <v-btn v-if="amazing" variant="tonal" size="small" data-testid="draft-have-a-look" @click="haveALook">Have a look</v-btn>
        <v-btn v-else variant="tonal" size="small" @click="openApp({ slug: body.slug, name: body.name || body.slug }, `/apps/${body.slug}?version=draft`)">Preview</v-btn>
        <v-btn v-if="seated" color="primary" variant="flat" size="small" :disabled="state === 'publishing'" @click="publish">{{ state === "publishing" ? "Publishing…" : "Publish" }}</v-btn>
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
