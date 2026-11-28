<script setup>
import { computed } from "vue";
import { RouterView, useRoute } from "vue-router";
import ShellErrorHost from "@jskit-ai/shell-web/client/components/ShellErrorHost";
import MercbotInstallGuide from "@/components/mercbot/MercbotInstallGuide.vue";
import MercbotInstallSection from "@/components/mercbot/MercbotInstallSection.vue";

// On a phone, the home page opens with the invitation to install Mercbot at its top (D-157): Mercbot's main address,
// whatever page a copy built on Mercbot puts there (a front page for people signed out), so everyone sees it first;
// signed in, the home's shell has it at its top. The install guide is the whole app's, wherever Install is chosen.
const route = useRoute();
const homePage = computed(() => route.path === "/");
</script>

<template>
  <v-app>
    <MercbotInstallSection v-if="homePage" class="mb-install--page" />
    <RouterView />
    <MercbotInstallGuide />
    <ShellErrorHost />
  </v-app>
</template>
