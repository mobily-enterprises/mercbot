<script setup>
import { ref } from "vue";
import { appsApi } from "./appsApi.js";

// An app whose template needs AI, without it switched on (D-136): an owner or admin switches it on here, as in its Logic
// tab, and anyone else is told who can.
const props = defineProps({
  slug: { type: String, required: true },
  // The app as it was read: its `app` and `canManage`.
  loaded: { type: Object, required: true }
});
const emit = defineEmits(["switched", "failed"]);
const switching = ref(false);
async function switchOn() {
  switching.value = true;
  try {
    await appsApi.allowConnected(props.slug, [...new Set([...(props.loaded.app.connectedAccess || []), "ai"])]);
    emit("switched");
  } catch (error) {
    emit("failed", error);
  } finally {
    switching.value = false;
  }
}
</script>

<template>
  <v-alert type="warning" variant="tonal" density="compact" rounded="0" class="app-needs-ai" data-testid="app-needs-ai">
    <div class="d-flex align-center flex-wrap ga-3">
      <span v-if="loaded.canManage">{{ loaded.app.name }} uses AI for its work, and AI isn't switched on for it yet.</span>
      <span v-else>{{ loaded.app.name }} uses AI for its work, and AI isn't switched on for it yet: an owner or admin of this home can switch it on.</span>
      <v-spacer />
      <v-btn v-if="loaded.canManage" color="primary" variant="flat" size="small" :disabled="switching" @click="switchOn">{{ switching ? "Switching on…" : "Switch on AI" }}</v-btn>
    </div>
  </v-alert>
</template>

<style scoped>
.app-needs-ai {
  flex: 0 0 auto;
}
</style>
