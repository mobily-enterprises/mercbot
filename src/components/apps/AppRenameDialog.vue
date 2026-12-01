<script setup>
import { computed, ref, watch } from "vue";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { appsApi } from "./appsApi.js";

// Renaming an app (the owner, 1 Dec): owners and admins give it a new name, from its tile's menu or its details. The
// name changes wherever it shows; its address, which the dialog shows, stays.
const props = defineProps({
  // The app: { slug, name }, or null while closed.
  app: { type: Object, default: null }
});
const emit = defineEmits(["close", "renamed", "failed"]);
const paths = usePaths();
const name = ref("");
const saving = ref(false);
watch(() => props.app, (app) => {
  name.value = app?.name || "";
}, { immediate: true });
const trimmed = computed(() => name.value.trim());
const problem = computed(() => (trimmed.value.length > 80 ? "At most 80 characters." : ""));
const address = computed(() => (props.app ? paths.page(`/apps/${props.app.slug}`) : ""));

async function rename() {
  if (saving.value || !trimmed.value || problem.value) return;
  saving.value = true;
  try {
    const renamed = await appsApi.renameApp(props.app.slug, trimmed.value);
    window.dispatchEvent(new CustomEvent("mercbot:apps-changed"));
    emit("renamed", renamed.name);
  } catch (error) {
    emit("failed", error?.message || "The app couldn't be renamed.");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <v-dialog :model-value="Boolean(app)" max-width="480" @update:model-value="(open) => !open && emit('close')">
    <v-card v-if="app" rounded="xl" class="pa-6" data-testid="app-rename-dialog">
      <div class="mb-text-22 mb-text-strong mb-4">Rename {{ app.name }}</div>
      <v-text-field
        v-model="name"
        label="Name"
        variant="outlined"
        autofocus
        :error-messages="problem"
        :hint="`Its address stays ${address}`"
        persistent-hint
        @keydown.enter.prevent="rename"
      />
      <div class="d-flex justify-end flex-wrap ga-2 mt-4">
        <v-btn variant="text" @click="emit('close')">Cancel</v-btn>
        <v-btn color="primary" variant="flat" :disabled="!trimmed || Boolean(problem)" v-pending="saving" @click="rename">Rename</v-btn>
      </div>
    </v-card>
  </v-dialog>
</template>
