<script setup>
import { computed, inject, onMounted, shallowRef } from "vue";
import AppViewBody from "./AppViewBody.vue";
import { appsApi, errorText } from "./appsApi.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A view shown inside an app's screen (D-55): shared, it's the view's current version through its
// own routes; a copy, it's a screen of this app. Its parameters are worked out on the screen around it. A view that isn't
// there says it isn't available here; a read that failed otherwise says so, with Try again, in the server's words when it
// refused (D-220).
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const host = inject(APP_SCREEN_KEY);
const shared = shallowRef(null);
const sharedTitle = shallowRef("");
// Why the shared view isn't shown: "missing" (a 404) or "failed" (any other failure); "" while it loads or once shown.
const failure = shallowRef("");
// What a failed read says: the server's refusal, else "This view couldn't load.".
const failedWords = shallowRef("");

const params = computed(() =>
  Object.fromEntries(Object.entries(props.node.params || {}).map(([name, value]) => [name, String(host.evaluate(value, props.scope) ?? "")])));
const copy = computed(() => {
  const screen = props.node.screen && host.screens?.[props.node.screen];
  return screen ? { slug: host.slug, version: host.version, screenKey: props.node.screen, screen, tables: host.tables } : null;
});
const source = computed(() => copy.value || shared.value);
// Its name to a screen reader, as a group among the screen's parts: the shared view's title, or, for a copy, that it's one.
const name = computed(() => (copy.value ? "This app's copy of a view" : sharedTitle.value || "A view"));
const problem = computed(() => {
  if (failure.value === "missing" || (props.node.screen && !copy.value)) return "This view isn't available here.";
  return failure.value === "failed" ? failedWords.value : "";
});
const retryable = computed(() => failure.value === "failed");

async function load() {
  failure.value = "";
  try {
    const { app, screen, tables, style } = await appsApi.viewPart(props.node.view);
    shared.value = { slug: app.slug, screen, tables, area: app.id, css: style || "" };
    sharedTitle.value = app.name;
  } catch (error) {
    failedWords.value = errorText(error, "This view couldn't load.");
    failure.value = error?.status === 404 ? "missing" : "failed";
  }
}

onMounted(() => {
  if (!props.node.screen) load();
});
</script>

<template>
  <v-alert v-if="retryable" type="error" variant="tonal" density="compact">
    {{ problem }}
    <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
  </v-alert>
  <!-- Not there for this screen: said in place, as a failed read is (docs/ui-style.md, section 9). -->
  <v-alert v-else-if="problem" type="info" variant="tonal" density="compact">{{ problem }}</v-alert>
  <AppViewBody v-else-if="source" :key="JSON.stringify(params)" v-bind="source" :params="params" :path="`${path}/view/`" role="group" :aria-label="name" />
  <v-skeleton-loader v-else type="table-tbody" />
</template>
