<script setup>
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";

// An address Mercbot doesn't have: a card on the page (docs/ui-style.md: 12px corners, 1px outline-variant border, the
// page's title at 22px/600) with Open Mercbot as the dark pill.
const paths = usePaths();
const title = "Page not found";
const message = "There's nothing at this address. Check the link, or open Mercbot and find it from there.";
</script>

<template>
  <main class="mb-not-found">
    <section class="mb-not-found__card">
      <h1 class="mb-not-found__title">{{ title }}</h1>
      <p class="mb-not-found__text">{{ message }}</p>
      <MercbotPill tone="dark" :to="paths.page('/', { surface: 'start' })">Open Mercbot</MercbotPill>
    </section>
  </main>
</template>

<style scoped>
.mb-not-found {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  padding: 24px;
  background: rgb(var(--v-theme-background));
}

.mb-not-found__card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  max-width: 420px;
  padding: 24px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
}

.mb-not-found__title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  line-height: 28px;
}

.mb-not-found__text {
  margin: 0 0 6px;
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
