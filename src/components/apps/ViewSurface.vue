<script>
import { useCurrencySource } from "@local/apps/shared";
import { appsApi } from "./appsApi.js";

// A view's cards in a chat read it once between them: its part and look (GET /apps/:slug/part?look=1), not the whole app
// page each, while any of them shows it. A read that failed is dropped, so the next try reads again. Its money shows in
// the home's currency, which the read says.
const cardReads = new Map();

/** A view's card read, shared by its cards: `{ read, release }`. */
export function cardRead(slug) {
  let entry = cardReads.get(slug);
  if (!entry) {
    entry = { holders: 0, read: null };
    entry.read = appsApi.viewPart(slug, { look: true }).then(
      ({ app, screen, tables, style, theme, currency }) => {
        useCurrencySource(() => currency || null);
        return { app, version: { id: app.id }, definition: { screens: { main: screen } }, tables, style, theme };
      },
      (error) => {
        if (cardReads.get(slug) === entry) cardReads.delete(slug);
        throw error;
      }
    );
    cardReads.set(slug, entry);
  }
  entry.holders += 1;
  let released = false;
  return {
    read: entry.read,
    release() {
      if (released) return;
      released = true;
      entry.holders -= 1;
      if (entry.holders <= 0 && cardReads.get(slug) === entry) cardReads.delete(slug);
    }
  };
}
</script>

<script setup>
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { saidByServer } from "../mercbot/accountApi.js";
import AppTheme from "./AppTheme.vue";
import AppViewBody from "./AppViewBody.vue";

// A view by its key, in its own look, for its card and its viewer (D-55). `shown` holds it back until
// it's first seen; `reloads` going up reads it again, after a restore. It tells the page when it
// has loaded, and when it isn't there for this person. On a card (`card`), it reads what the card draws alone, once for
// all of the view's cards on the page (cardRead).
const props = defineProps({
  slug: { type: String, required: true },
  shown: { type: Boolean, default: true },
  visible: { type: Boolean, default: true },
  reloads: { type: Number, default: 0 },
  card: { type: Boolean, default: false }
});
const emit = defineEmits(["loaded", "missing"]);
const loaded = shallowRef(null);
// A view that isn't there (404: retired, D-62) is missing; a read that failed (the server, the connection) only failed,
// and is read again when it next comes into sight. `failed` says why (the shared rule), or is "".
const failed = ref("");
let held = null;

async function read() {
  if (!props.card) return appsApi.get(props.slug);
  held?.release();
  held = cardRead(props.slug);
  return held.read;
}

async function load() {
  failed.value = "";
  try {
    loaded.value = await read();
    emit("loaded", loaded.value);
  } catch (error) {
    if (error?.status === 404) emit("missing");
    else failed.value = saidByServer(error, "This view couldn't load.");
  }
}
onMounted(() => props.shown && load());
onBeforeUnmount(() => held?.release());
watch(() => props.shown, (shown) => shown && !loaded.value && load());
watch(() => props.visible, (visible) => visible && failed.value && load());
watch(() => props.reloads, load);
</script>

<template>
  <AppTheme v-if="loaded?.definition" :theme="loaded.theme">
    <AppViewBody
      :key="loaded.version.id"
      :slug="loaded.app.slug"
      :screen="loaded.definition.screens.main"
      :tables="loaded.tables"
      :area="loaded.app.id"
      :css="loaded.style || ''"
      :visible="visible"
    />
  </AppTheme>
  <!-- On a card (inside its button, and read again once it's back in sight) it only says so; in the viewer it offers
       Try again. -->
  <p v-else-if="failed && card" class="mb-0 text-on-surface-variant" role="alert">{{ failed }}</p>
  <v-alert v-else-if="failed" type="error" variant="tonal" density="compact" data-testid="view-surface-problem">
    {{ failed }}
    <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
  </v-alert>
  <v-skeleton-loader v-else type="table-tbody" />
</template>
