<script setup>
// The shell's loading look (docs/ui-style.md, section 9): the background and the sidebar's column, as the home's first
// page draws it while its chats load (src/pages/w/[workspaceSlug]/index.vue), so a page that comes before it (the start
// page, a home's gate) never stands blank and nothing jumps on the way to the shell. `label` is what a screen reader hears.
// A read that failed (`problem`) is said on the same look, with Try again (`retry`), and it no longer says it's loading.
// In amazing mode (D-322) it's the background alone: no frame of amazing mode shows Classic's sidebar. The mode is the
// device's, read before the first frame.
import MercbotPill from "./MercbotPill.vue";
import { shellPreferences } from "./shellPreferences.js";

defineProps({
  label: { type: String, required: true },
  problem: { type: String, default: "" }
});
const emit = defineEmits(["retry"]);
</script>

<template>
  <div class="mb-shell-loading" :role="problem ? undefined : 'status'" :aria-busy="problem ? undefined : 'true'">
    <div v-if="shellPreferences.mode !== 'amazing'" class="mb-shell-loading__sidebar" />
    <div v-if="problem" class="mb-shell-loading__problem" role="alert">
      <p>{{ problem }}</p>
      <MercbotPill @click="emit('retry')">Try again</MercbotPill>
    </div>
    <span v-else class="d-sr-only">{{ label }}</span>
  </div>
</template>

<style scoped>
.mb-shell-loading {
  position: fixed;
  inset: 0;
  display: flex;
  background: rgb(var(--v-theme-background));
}

.mb-shell-loading__sidebar {
  width: 280px;
  height: 100%;
  border-right: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-surface-container-low));
}

.mb-shell-loading__problem {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  font-size: 13px;
}

/* A phone has no sidebar beside the chat (docs/ui-style.md, section 7): the loading look is the page alone. */
@media (max-width: 599px) {
  .mb-shell-loading__sidebar {
    display: none;
  }
}
</style>
