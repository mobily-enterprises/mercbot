<script setup>
import { computed, ref, watch } from "vue";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { appsApi, errorText } from "./appsApi.js";
import { useReturnFocus } from "../mercbot/useReturnFocus.js";

// Renaming an app (the owner, 1 Dec): owners and admins give it a new name, from its tile's menu or its details. The
// name changes wherever it shows; its address, which the dialog shows, stays. A name the server refuses (another app has
// it) keeps the dialog open with the name typed, its reason under the field, until the name changes.
const props = defineProps({
  // The app: { slug, name }, or null while closed.
  app: { type: Object, default: null }
});
useReturnFocus(() => Boolean(props.app));
const emit = defineEmits(["close", "renamed"]);
const paths = usePaths();
const name = ref("");
const saving = ref(false);
// Why the server refused the name sent (`for`), shown while the name is still that one.
const refused = ref({ for: "", why: "" });
watch(() => props.app, (app) => {
  name.value = app?.name || "";
  refused.value = { for: "", why: "" };
}, { immediate: true });
const trimmed = computed(() => name.value.trim());
const problem = computed(() => {
  if (trimmed.value.length > 80) return "At most 80 characters.";
  return refused.value.for && refused.value.for === trimmed.value ? refused.value.why : "";
});
const address = computed(() => (props.app ? paths.page(`/apps/${props.app.slug}`) : ""));

async function rename() {
  // A name refused before may be sent again (a lost connection); one too long never is.
  if (saving.value || !trimmed.value || trimmed.value.length > 80) return;
  saving.value = true;
  try {
    const renamed = await appsApi.renameApp(props.app.slug, trimmed.value);
    window.dispatchEvent(new CustomEvent("mercbot:apps-changed"));
    emit("renamed", renamed.name);
  } catch (error) {
    refused.value = { for: trimmed.value, why: errorText(error, "The app couldn't be renamed. Try again.") };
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
        <v-btn color="primary" variant="flat" :disabled="!trimmed || trimmed.length > 80" v-pending="saving" @click="rename">Rename</v-btn>
      </div>
    </v-card>
  </v-dialog>
</template>
