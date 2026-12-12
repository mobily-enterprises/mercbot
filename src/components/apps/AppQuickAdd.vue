<script setup>
import { computed, inject, onBeforeUnmount, ref } from "vue";
import { ICON_PATHS } from "./appRuntime.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A quick-add box (D-165): one line that adds on Enter. Its `onEnter` steps run on the server with what was typed as
// input.value, and the box clears once they ran. With `suggest`, the titles of that list's records that hold what's
// typed show under it as the person types, searched on the server as a list's search box is; picking one fills the
// box. Bound to a screen value (`bind`), it keeps that value as it types, as any box does. It is Material 3's outlined
// text field with a leading add icon, in the look's field shape; only a search is the pill-shaped search bar (AppNode).
// While its own steps run it shows its loading line; another part's steps never disable it. Its `hint` is Material 3's
// helper text under it (an example of what to type) and its `suffix` the unit after it.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const stateName = String(props.node.bind || "").split(".")[1] || null;
const own = ref("");
const text = computed({
  get: () => (stateName ? String(runtime.state?.[stateName] ?? "") : own.value),
  set: (next) => {
    if (stateName && runtime.state) runtime.state[stateName] = next ?? "";
    else own.value = next ?? "";
  }
});
const adding = ref(false);

// Suggestions: the list's records as the server answered the search for what's typed, at most six, while something is
// typed that isn't one of them yet. The box searches its list on the server as the list's own search box does, which is
// the one search a screen's list can ask for (runtime.js listSearch: the words in any of its stored text fields, the
// title among them); only those matches whose title holds the words are kept here, since a suggestion is a title. They
// are drawn from the page the list shows, which says itself when it holds more (Show more), so a title is suggested
// from what the person can see.
const SHOWN = 6;
const list = computed(() => runtime.referenced(props.node.suggest) || null);
const titleOf = (record) => {
  const table = runtime.queryTable(list.value);
  const key = table?.titleField || table?.fields.find((field) => field.type === "text")?.key;
  return String(record?.[key] ?? "").trim();
};
const suggestions = computed(() => {
  const words = text.value.trim().toLowerCase();
  if (!list.value || !words) return [];
  const records = Array.isArray(runtime.data[list.value]) ? runtime.data[list.value] : [];
  const titles = records.map(titleOf).filter((title) => title && title.toLowerCase().includes(words) && title.toLowerCase() !== words);
  return [...new Set(titles)].slice(0, SHOWN);
});
let searching = null;
function typing(next) {
  text.value = next;
  if (!list.value) return;
  clearTimeout(searching);
  searching = setTimeout(() => runtime.browse(list.value, { search: String(next || "").trim() }), 250);
}
onBeforeUnmount(() => clearTimeout(searching));

async function add() {
  const typed = text.value.trim();
  if (!typed || adding.value) return;
  adding.value = true;
  try {
    const result = await runtime.run(`${props.path}/onEnter`, { typed });
    if (result) {
      text.value = "";
      clearTimeout(searching);
      if (list.value) runtime.browse(list.value, { search: "" });
    }
  } finally {
    adding.value = false;
  }
}
const pick = (title) => {
  text.value = title;
};
</script>

<template>
  <div class="app-quick-add">
    <v-text-field
      :model-value="text"
      :label="runtime.evaluate(node.label)"
      :prepend-inner-icon="ICON_PATHS[node.icon] || '$add'"
      :loading="adding"
      :hint="node.hint || undefined"
      :persistent-hint="Boolean(node.hint)"
      :suffix="node.suffix || undefined"
      density="comfortable"
      variant="outlined"
      :hide-details="!node.hint"
      autocomplete="off"
      enterkeyhint="done"
      class="app-input"
      @update:model-value="typing"
      @keydown.enter.prevent="add"
    />
    <v-list v-if="suggestions.length" class="app-quick-add__suggestions" aria-label="Suggestions">
      <v-list-item v-for="title in suggestions" :key="title" :title="title" class="mb-text-13" @click="pick(title)" />
    </v-list>
  </div>
</template>

<style scoped>
.app-quick-add {
  max-width: 360px;
}
/* A hint wraps and is never cut off (Material 3's body-small, 12/16): Vuetify's 12px lines in a box that hides what
   overflows it lost the foot of a second line. */
.app-quick-add :deep(.v-messages__message) {
  line-height: 16px;
}
.app-quick-add :deep(.v-input__details) {
  overflow: visible;
}
.app-quick-add__suggestions {
  margin-top: 4px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
}
</style>
