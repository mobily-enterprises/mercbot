<script setup>
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotPill from "../mercbot/MercbotPill.vue";
import { appsApi } from "./appsApi.js";

// A copy of a view whose original has moved on (D-55): the live app asks, once per new version, whether to update it;
// Update makes the change in the draft and opens it there, Not now asks again only for a newer version. The platform's
// notice over the app, so its main action is Mercbot's dark pill (docs/ui-style.md, section 6).
const props = defineProps({
  slug: { type: String, required: true },
  // The app as it was read: its `copyUpdates`.
  loaded: { type: Object, default: null },
  version: { type: String, required: true }
});
const emit = defineEmits(["failed"]);
const route = useRoute();
const router = useRouter();

const SKIPPED = "mercbot.view-copies-skipped";
const skipped = ref((() => {
  try {
    return JSON.parse(window.localStorage.getItem(SKIPPED) || "{}") || {};
  } catch {
    return {};
  }
})());
const skipKey = (update) => `${props.slug}/${update.screen}`;
const update = computed(() => (props.version === "live" ? (props.loaded?.copyUpdates || []).find((each) => skipped.value[skipKey(each)] !== each.to) : null));
function skip() {
  skipped.value = { ...skipped.value, [skipKey(update.value)]: update.value.to };
  try {
    window.localStorage.setItem(SKIPPED, JSON.stringify(skipped.value));
  } catch {
    // Without storage it may ask again next time.
  }
}
const updating = ref(false);
async function updateCopy() {
  updating.value = true;
  try {
    await appsApi.updateCopy(props.slug, update.value.screen);
    await router.replace({ path: route.path, query: { version: "draft" } });
  } catch (error) {
    emit("failed", error);
  } finally {
    updating.value = false;
  }
}
</script>

<template>
  <v-alert v-if="update" type="info" variant="tonal" density="compact" rounded="0" class="app-copy-update">
    <div class="d-flex align-center flex-wrap ga-3">
      <span>"{{ update.title }}" has changed since this app copied it. Update it? You'll preview the change before anyone else sees it.</span>
      <v-spacer />
      <v-btn variant="text" size="small" @click="skip">Not now</v-btn>
      <MercbotPill v-pending="updating" tone="dark" @click="updateCopy">Update</MercbotPill>
    </div>
  </v-alert>
</template>

<style scoped>
.app-copy-update {
  flex: 0 0 auto;
}
</style>
