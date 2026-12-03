<script setup>
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
const paths = usePaths();
const title = "Page not found";
const message = "There's nothing at this address. Check the link, or open Mercbot and find it from there.";
</script>

<template>
  <v-container class="fill-height d-flex align-center justify-center">
    <v-sheet class="pa-6 pa-md-8 text-center" max-width="560" rounded="xl" color="surface-container-low">
      <h1 class="mb-3">{{ title }}</h1>
      <p class="text-on-surface-variant mb-6">{{ message }}</p>
      <v-btn color="primary" variant="flat" size="large" :to="paths.page('/', { surface: 'start' })">Open Mercbot</v-btn>
    </v-sheet>
  </v-container>
</template>
