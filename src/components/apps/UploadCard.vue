<script setup>
import { computed } from "vue";
import { formatSize } from "@/components/mercbot/filesApi.js";

// A file being added, the same everywhere one is (an app's form, a record dialog, the Files area; the person, 28 Nov):
// its name and size; while it goes up, how much has gone and Cancel; when it didn't, why, with Try again and Remove.
const props = defineProps({
  name: { type: String, required: true },
  size: { type: Number, default: null },
  // It's going up now.
  going: { type: Boolean, default: false },
  // How much has gone, in percent; null before the browser has said.
  percent: { type: Number, default: null },
  // Why it didn't go up, or "".
  problem: { type: String, default: "" },
  picture: { type: Boolean, default: false }
});
const emit = defineEmits(["cancel", "retry", "remove"]);
// Once all of it has gone, the server still checks and stores it (a big book takes a while): it says so, never "100%".
const status = computed(() => {
  if (props.percent === null) return "Starting the upload…";
  return props.percent >= 100 ? "Uploaded; saving it…" : `Uploading… ${props.percent}%`;
});
</script>

<template>
  <div class="upload-card" :class="{ 'upload-card--failed': problem }" data-testid="upload-card">
    <v-icon :icon="picture ? '$image' : '$attachFile'" :color="problem ? 'error' : 'on-surface-variant'" />
    <div class="upload-card__body">
      <div class="text-body-medium text-truncate">{{ name }}</div>
      <template v-if="going">
        <v-progress-linear
          :model-value="percent ?? 0"
          :indeterminate="percent === null"
          color="primary"
          height="4"
          rounded
          class="my-1"
          :aria-label="`Uploading ${name}`"
        />
        <div class="upload-card__status text-body-small" role="status" aria-live="polite">{{ status }}</div>
      </template>
      <div v-else-if="problem" class="text-body-small text-error" role="alert">Didn't upload: {{ problem }}</div>
      <div v-else-if="size !== null" class="text-body-small text-on-surface-variant">{{ formatSize(size) }}</div>
    </div>
    <div class="upload-card__actions">
      <!-- Enabled whatever else is: stopping a file going up is always possible. -->
      <v-btn v-if="going" variant="text" size="small" :disabled="false" @click="emit('cancel')">Cancel</v-btn>
      <template v-else>
        <v-btn v-if="problem" variant="text" size="small" :disabled="false" @click="emit('retry')">Try again</v-btn>
        <v-btn variant="text" size="small" :aria-label="`Remove ${name}`" @click="emit('remove')">Remove</v-btn>
      </template>
    </div>
  </div>
</template>

<style scoped>
.upload-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 8px 8px 8px 16px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface-container-low));
}

.upload-card--failed {
  border-color: rgb(var(--v-theme-error));
}

/* On a narrow card (a phone), the buttons go under the words rather than squeezing them. */
.upload-card__body {
  flex: 1 1 180px;
  min-width: 0;
}

.upload-card__status {
  color: rgb(var(--v-theme-on-surface-variant));
  font-variant-numeric: tabular-nums;
}

.upload-card__actions {
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
  margin-left: auto;
}
</style>
