<route lang="json">
{
  "meta": {
    "jskit": {
      "parent": "/apps/:slug"
    }
  }
}
</route>

<script setup>
// Every screen of an app, in one page so moving between them never reloads the app (D-161). Its parent is the app's
// first screen (D-167): below the top level the shell's Up goes back along the trail, else there; on a top-level screen
// the app claims the page's close, so the same control is the ✕ that leaves the app.
import AppFrame from "@/components/apps/AppFrame.vue";
</script>

<template>
  <AppFrame />
</template>
