<script setup>
import { onMounted, ref, shallowRef, watch } from "vue";
import AppTheme from "./AppTheme.vue";
import AppViewBody from "./AppViewBody.vue";
import { appsApi } from "./appsApi.js";

// A view by its key, in its own look, for its card and its viewer (D-55). `shown` holds it back until
// it's first seen; `reloads` going up reads it again, after a restore. It tells the page when it
// has loaded, and when it isn't there for this person.
const props = defineProps({
  slug: { type: String, required: true },
  shown: { type: Boolean, default: true },
  visible: { type: Boolean, default: true },
  reloads: { type: Number, default: 0 }
});
const emit = defineEmits(["loaded", "missing"]);
const loaded = shallowRef(null);
// A view that isn't there (404: retired, D-62) is missing; a read that failed (the server, the connection) only failed,
// and is read again when it next comes into sight.
const failed = ref(false);

async function load() {
  failed.value = false;
  try {
    loaded.value = await appsApi.get(props.slug);
    emit("loaded", loaded.value);
  } catch (error) {
    if (error?.status === 404) emit("missing");
    else failed.value = true;
  }
}
onMounted(() => props.shown && load());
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
  <p v-else-if="failed" class="mb-0 text-on-surface-variant" role="alert">This view couldn't load. Try again in a moment.</p>
  <v-skeleton-loader v-else type="table-tbody" />
</template>
