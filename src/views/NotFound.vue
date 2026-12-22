<script setup>
import { computed } from "vue";
import { useRoute } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";

// An address Mercbot doesn't have: a card on the page (docs/ui-style.md: 12px corners, 1px outline-variant border, the
// page's title at 22px/600) with Open Mercbot as the dark pill. A home's address (/w/<home>/…) the person isn't in, which
// is all a home they can't open shows, says so as a home and offers their own homes; whether that home exists stays
// unsaid.
const paths = usePaths();
const route = useRoute();
const aHome = computed(() => /^\/w\/[^/]+/u.test(route?.path || ""));
const said = computed(() => (aHome.value
  ? { title: "You're not in this home", message: "There's no home of yours at this address. If someone shared it with you, ask them to invite you.", button: "Go to your homes" }
  : { title: "Page not found", message: "There's nothing at this address. Check the link, or open Mercbot and find it from there.", button: "Open Mercbot" }));
</script>

<template>
  <main class="mb-not-found">
    <section class="mb-not-found__card">
      <h1 class="mb-not-found__title">{{ said.title }}</h1>
      <p class="mb-not-found__text">{{ said.message }}</p>
      <MercbotPill tone="dark" :to="paths.page('/', { surface: 'start' })">{{ said.button }}</MercbotPill>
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
