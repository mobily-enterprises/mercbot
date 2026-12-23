<script setup>
import { ref, watch } from "vue";
import { useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { appsApi, errorText } from "./appsApi.js";
import { askBuilder } from "./askInChat.js";
import { useReturnFocus } from "../mercbot/useReturnFocus.js";
import MercbotDialogFrame from "../mercbot/MercbotDialogFrame.vue";
import MercbotPill from "../mercbot/MercbotPill.vue";

// Has updates (D-162): an app's template has improved, and the update is the person's choice. An app that still follows
// its template takes the new version at once, with no AI; a fork's update is merged by the Builder in two steps, first
// explaining what would change, then, when the person says so, applying it, which is AI work, counted in the home's Spending.
// An update that failed (its records couldn't come along, D-169, or it doesn't fit the home) changed nothing, and the app
// still follows its template, its update still there to take: the dialog says so, in the server's words, and the
// Builder has already taken it over in its chat for the app, which it opens.
const props = defineProps({
  // The app: { slug, name, forked }.
  app: { type: Object, default: null }
});
useReturnFocus(() => Boolean(props.app));
const emit = defineEmits(["close", "updated", "failed"]);
const router = useRouter();
const paths = usePaths();
const busy = ref(false);
// An update that failed: { warning, chatId } (chatId null when the Builder couldn't be told).
const failure = ref(null);
watch(() => props.app, () => {
  failure.value = null;
});

const EXPLORE = "Its template has an update. Before changing anything, compare this app with its template's latest " +
  "version and explain what would change and how, including which of my changes would be kept. " +
  "Don't apply it yet.";

async function update() {
  if (busy.value) return;
  busy.value = true;
  try {
    const { updated, failed, warning, builder } = await appsApi.takeTemplateUpdate(props.app.slug);
    if (failed) {
      failure.value = { warning, chatId: builder?.chatId ?? null };
      return;
    }
    emit("updated", updated ? `${props.app.name} is on its new version.` : `${props.app.name} was up to date already.`);
  } catch (error) {
    emit("failed", errorText(error, "The update didn't go through. Try again."));
  } finally {
    busy.value = false;
  }
}

/** Closing after a failed update: the app is as it was, still with its update, and its page reads it again. */
function closeFailure() {
  const told = Boolean(failure.value.chatId);
  failure.value = null;
  emit("updated", told
    ? `${props.app.name} is as it was: its update is waiting for you in the Builder's chat.`
    : `${props.app.name} is as it was, and its update is still there: ask the Builder to finish it, or press Update again later.`);
}

function openBuilderChat() {
  const chat = failure.value.chatId;
  failure.value = null;
  emit("close");
  router.push({ path: paths.page("/"), query: { chat } });
}

async function explore() {
  if (busy.value) return;
  busy.value = true;
  try {
    await askBuilder(router, { chat: paths.page("/"), appSlug: props.app.slug, line: EXPLORE, send: true });
    emit("close");
  } catch (error) {
    emit("failed", errorText(error, "The Builder's chat couldn't open. Try again."));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <MercbotDialogFrame
    :open="Boolean(app)"
    :title="!app ? '' : failure ? `${app.name} wasn't updated` : app.forked ? `${app.name} has updates` : `A new version of ${app.name}`"
    :width="480"
    :frame="{ 'data-testid': 'app-update-dialog' }"
    @close="emit('close')"
  >
    <template v-if="!app" />
    <div v-else-if="failure" class="mb-text-14" data-testid="app-update-warning">{{ failure.warning }}</div>
    <template v-else-if="app.forked">
      <div class="mb-text-14 mb-3">
        You've changed this app, so its template's update has to be merged with your changes.
      </div>
      <ol class="app-update__steps mb-text-14">
        <li><strong>Explore the differences.</strong> The Builder compares the two and explains what would change and how. Nothing changes yet.</li>
        <li><strong>Apply them</strong>, if you want to, when the Builder asks. It makes a draft for you to check and publish.</li>
      </ol>
      <div class="mb-text-13 text-on-surface-variant">Both steps are AI work, counted in Spending, applying more than exploring.</div>
    </template>
    <template v-else>
      <div class="mb-text-14 mb-3">
        Its template has improved. Updating moves {{ app.name }} to the new version for everyone in this home: its
        screens and how it works change, and all its records stay.
      </div>
      <div class="mb-text-13 text-on-surface-variant">It uses no AI: nothing is added to Spending.</div>
    </template>
    <template #actions>
      <template v-if="failure">
        <MercbotPill @click="closeFailure">Close</MercbotPill>
        <MercbotPill v-if="failure.chatId" tone="dark" @click="openBuilderChat">Open the Builder's chat</MercbotPill>
      </template>
      <template v-else-if="app?.forked">
        <MercbotPill :disabled="busy" @click="emit('close')">Not now</MercbotPill>
        <MercbotPill v-pending="busy" tone="dark" @click="explore">Explore the differences</MercbotPill>
      </template>
      <template v-else>
        <MercbotPill :disabled="busy" @click="emit('close')">Not now</MercbotPill>
        <MercbotPill v-pending="busy" tone="dark" @click="update">Update</MercbotPill>
      </template>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.app-update__steps {
  margin: 0 0 12px;
  padding-left: 20px;
}
.app-update__steps li + li {
  margin-top: 6px;
}
</style>
