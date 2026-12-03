<script setup>
import { computed, defineAsyncComponent, ref, watch } from "vue";
import { RouterView, useRoute } from "vue-router";
import ShellErrorHost from "@jskit-ai/shell-web/client/components/ShellErrorHost";
import { useAppInstall } from "@/components/mercbot/appInstall.js";

// Every page loads this file first, so the install invitation and guide load only when they show: the section on the
// home page, the guide the first time Install opens it (it then stays, so it closes as a dialog does). Their faces and
// artwork are no part of every page's first load.
const MercbotInstallGuide = defineAsyncComponent(() => import("@/components/mercbot/MercbotInstallGuide.vue"));
const MercbotInstallSection = defineAsyncComponent(() => import("@/components/mercbot/MercbotInstallSection.vue"));

// On a phone, the home page opens with the invitation to install Mercbot at its top (D-157): Mercbot's main address,
// whatever page a copy built on Mercbot puts there (a front page for people signed out), so everyone sees it first;
// signed in, the home's shell has it at its top. The install guide is the whole app's, wherever Install is chosen.
const route = useRoute();
const homePage = computed(() => route.path === "/");
const install = useAppInstall();
const guideWanted = ref(false);
watch(() => install.state.guide, (guide) => {
  if (guide) guideWanted.value = true;
}, { immediate: true });
</script>

<template>
  <v-app>
    <MercbotInstallSection v-if="homePage && install.invitesInstall.value" class="mb-install--page" />
    <RouterView />
    <MercbotInstallGuide v-if="guideWanted" />
    <ShellErrorHost />
  </v-app>
</template>
