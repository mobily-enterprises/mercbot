<script setup>
import { ref } from "vue";
import { useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { appsApi } from "./appsApi.js";
import { askBuilder } from "./askInChat.js";

// Has updates (D-162): an app's template has improved, and the update is the person's choice. An app that still follows
// its template takes the new version at once, with no AI; a fork's update is merged by the Builder in two steps, first
// explaining what would change, then, when the person says so, applying it, which is AI work, counted in the home's Spending.
const props = defineProps({
  // The app: { slug, name, forked }.
  app: { type: Object, default: null }
});
const emit = defineEmits(["close", "updated", "failed"]);
const router = useRouter();
const paths = usePaths();
const busy = ref(false);

const EXPLORE = "Its template has an update. Before changing anything, compare this app with its template's latest " +
  "version and explain what would change and how, including which of my changes would be kept. " +
  "Don't apply it yet.";

async function update() {
  busy.value = true;
  try {
    const { updated, forked } = await appsApi.takeTemplateUpdate(props.app.slug);
    emit("updated", forked
      ? `${props.app.name}'s update doesn't fit with this home as it is: ask the Builder to merge it.`
      : updated ? `${props.app.name} is on its new version.` : `${props.app.name} was up to date already.`);
  } catch (error) {
    emit("failed", error?.message || "The update didn't go through. Try again.");
  } finally {
    busy.value = false;
  }
}

async function explore() {
  busy.value = true;
  try {
    await askBuilder(router, { chat: paths.page("/"), appSlug: props.app.slug, line: EXPLORE });
    emit("close");
  } catch (error) {
    emit("failed", error?.status === 409 ? "This home has no Builder yet: an owner or admin chooses one in Settings, under Main bot and Builder." : error?.message || "The Builder's chat couldn't open.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <v-dialog :model-value="Boolean(app)" max-width="480" @update:model-value="(open) => !open && emit('close')">
    <v-card v-if="app" rounded="xl" class="pa-6" data-testid="app-update-dialog">
      <template v-if="app.forked">
        <div class="mb-text-22 mb-text-strong mb-3">{{ app.name }} has updates</div>
        <div class="mb-text-14 mb-3">
          You've changed this app, so its template's update has to be merged with your changes.
        </div>
        <ol class="app-update__steps mb-text-14">
          <li><strong>Explore the differences.</strong> The Builder compares the two and explains what would change and how. Nothing changes yet.</li>
          <li><strong>Apply them</strong>, if you want to, when the Builder asks. It makes a draft for you to check and publish.</li>
        </ol>
        <div class="mb-text-13 text-on-surface-variant mb-5">Both steps are AI work, counted in Spending, applying more than exploring.</div>
        <div class="d-flex justify-end flex-wrap ga-2">
          <v-btn variant="text" :disabled="busy" @click="emit('close')">Not now</v-btn>
          <v-btn color="primary" variant="flat" :loading="busy" @click="explore">Explore the differences</v-btn>
        </div>
      </template>
      <template v-else>
        <div class="mb-text-22 mb-text-strong mb-3">A new version of {{ app.name }}</div>
        <div class="mb-text-14 mb-3">
          Its template has improved. Updating moves {{ app.name }} to the new version for everyone in this home: its
          screens and how it works change, and all its records stay.
        </div>
        <div class="mb-text-13 text-on-surface-variant mb-5">It uses no AI: nothing is added to Spending.</div>
        <div class="d-flex justify-end flex-wrap ga-2">
          <v-btn variant="text" :disabled="busy" @click="emit('close')">Not now</v-btn>
          <v-btn color="primary" variant="flat" :loading="busy" @click="update">Update</v-btn>
        </div>
      </template>
    </v-card>
  </v-dialog>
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
