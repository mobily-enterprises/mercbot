<script setup>
import { useShellWebErrorRuntime } from "@jskit-ai/shell-web/client/error";
import { saidByServer } from "@/components/mercbot/accountApi.js";

// A section of Your account drawn as Settings draws its sections (Settings' rows and cards, src/styles/mercbot.css),
// for one of Mercbot's own (Your homes, Notifications) or one a copy adds (src/placementExtensions.js accountSections).
// It hears the section as Settings hears its own: `notify`, a short confirmation, and `failure`, what went wrong (the
// server's own words when it gave any), each said in the app's snackbar, as the shell says them.
// `sectionProps` are its placement's own props, passed on to it.
defineOptions({ inheritAttrs: false });
defineProps({ section: { type: Object, required: true }, sectionProps: { type: Object, default: () => ({}) } });
const errorRuntime = useShellWebErrorRuntime();

function notify(message) {
  errorRuntime.report({ source: "mercbot.account", message, intent: "action-feedback", severity: "success" });
}

function failure(cause) {
  errorRuntime.report({ source: "mercbot.account", message: saidByServer(cause, "That didn't work. Try again."), cause, intent: "action-feedback", severity: "error" });
}
</script>

<template>
  <div class="mb-account-section">
    <component :is="section" v-bind="sectionProps" @notify="notify" @failure="failure" />
  </div>
</template>

<style scoped>
/* On a phone a row's control goes under its words, as in Settings on a phone. */
@media (max-width: 599px) {
  .mb-account-section :deep(.mb-set-row) {
    flex-wrap: wrap;
  }

  .mb-account-section :deep(.mb-set-row__text) {
    flex-basis: 100%;
  }
}
</style>
