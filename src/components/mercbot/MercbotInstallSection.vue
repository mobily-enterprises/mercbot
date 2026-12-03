<script setup>
import { useId } from "vue";
import { BRAND_ORANGE } from "@/theme/palettes.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotPill from "./MercbotPill.vue";
import { useAppInstall } from "./appInstall.js";

// The invitation to install Mercbot (D-157): on a phone, a big section at the top of the home page, for everyone,
// signed in or not, on every visit until Mercbot runs as the installed app here; nothing puts it away. Its one button
// installs as Install app does (appInstall.js): the browser's own sheet where it offers one, else the guide for this
// device, which the app shows (MercbotInstallGuide.vue). Over an open chat it's one short bar (`compact`): the small
// cloud, the title and Install, so the conversation keeps the screen (D-242; the big section took about
// 310 px of a phone's 844 above the chat).
defineProps({
  compact: { type: Boolean, default: false }
});
const app = useAppInstall();
const titleId = `mb-install-${useId()}`;
// Mercbot's own cloud, its logo (D-44), looking happy to be asked.
const MERCBOT = { id: "install-mercbot", name: "Mercbot", color: BRAND_ORANGE, shape: "mercbot" };

function install() {
  void app.install();
}
</script>

<template>
  <section v-if="app.invitesInstall.value && compact" class="mb-install mb-install--compact" :aria-labelledby="titleId">
    <MercbotAvatar class="mb-install__cloud" :bot="MERCBOT" :size="28" state="happy" />
    <p :id="titleId" class="mb-install__title">Put Mercbot on your phone</p>
    <MercbotPill tone="dark" class="mb-install__button" aria-label="Install Mercbot" @click="install">Install</MercbotPill>
  </section>
  <section v-else-if="app.invitesInstall.value" class="mb-install" :aria-labelledby="titleId">
    <MercbotAvatar class="mb-install__cloud" :bot="MERCBOT" :size="96" state="happy" />
    <p :id="titleId" class="mb-install__title">Put Mercbot on your phone</p>
    <p class="mb-install__line">Install it right from here: no app store, nothing to download. It opens from its own icon and tells you when your bots have news.</p>
    <MercbotPill tone="dark" class="mb-install__button" @click="install">
      <v-icon icon="$mobile" size="20" /> Install Mercbot
    </MercbotPill>
  </section>
</template>

<style scoped>
/* A front-page section (docs/ui-style.md, "Front page"): the page's own surface, set apart from what follows by its
   border, the cloud large, and one big pill, half its height round, across the section. */
.mb-install {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: center;
  padding: 24px 16px 20px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-surface-container-low));
  color: rgb(var(--v-theme-on-surface));
  text-align: center;
}

/* On a page of its own the section keeps clear of a notch, as the shell does for itself (D-133). */
.mb-install--page {
  padding: calc(24px + env(safe-area-inset-top, 0)) calc(16px + env(safe-area-inset-right, 0)) 20px calc(16px + env(safe-area-inset-left, 0));
}

.mb-install__title {
  margin: 8px 0 0;
  font-size: 22px;
  font-weight: 600;
  line-height: 28px;
}

.mb-install__line {
  max-width: 420px;
  margin: 6px 0 0;
  font-size: 14px;
  line-height: 22px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-install__button {
  justify-content: center;
  width: 100%;
  max-width: 420px;
  height: 48px;
  margin-top: 16px;
  border-radius: 24px;
  font-size: 15px;
  font-weight: 600;
}

/* Over an open chat: one row, its title beside the cloud and Install at the end. */
.mb-install--compact {
  flex-direction: row;
  gap: 10px;
  padding: 8px 12px;
  text-align: left;
}

.mb-install--compact .mb-install__title {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-size: 14px;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-install--compact .mb-install__button {
  width: auto;
  height: 30px;
  margin: 0;
  padding: 0 14px;
  border-radius: 15px;
  font-size: 13px;
  font-weight: 400;
}
</style>
