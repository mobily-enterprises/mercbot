<script setup>
import { computed, ref } from "vue";
import iconUrl from "../../../favicon.svg";
import { versionInfo } from "./accountApi.js";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";

// About Mercbot, in the shared dialog frame (docs/ui-style.md, section 6), which gives the focus back as it closes: our
// icon, name, version and build, and a button that copies the version details, briefly saying so.
const open = defineModel({ type: Boolean, default: false });
const emit = defineEmits(["failure"]);
const info = versionInfo();
const copied = ref(false);
const builtOn = computed(() => (info.builtAt ? new Date(info.builtAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : "a development build"));

async function copy() {
  const lines = [
    `Version: ${info.version}`,
    `Built: ${info.builtAt || "development"}`,
    `Channel: ${info.channel}`,
    `System: ${info.platform}`
  ];
  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1300);
  } catch (error) {
    emit("failure", error);
  }
}
</script>

<template>
  <MercbotDialogFrame :open="open" title="About Mercbot" scrim="scrim" :opacity="0.5" @close="open = false">
    <div class="mb-about">
      <img class="mb-about__icon" :src="iconUrl" alt="" width="64" height="64">
      <p class="mb-about__name">Mercbot</p>
      <p class="mb-about__line">Version {{ info.version }}</p>
      <p class="mb-about__line">Built {{ builtOn }}</p>
      <p class="mb-about__copyright">© {{ new Date().getFullYear() }} Gigsnet Pty Ltd</p>
    </div>
    <template #actions>
      <MercbotPill tone="dark" @click="copy">{{ copied ? "Copied" : "Copy version info" }}</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-about {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px 0;
  text-align: center;
}

.mb-about__icon {
  border-radius: 12px;
}

.mb-about__name {
  margin: 12px 0 4px;
  font-size: 22px;
  font-weight: 600;
  line-height: 28px;
}

.mb-about__line {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-about__copyright {
  margin: 6px 0 0;
  font-size: 11px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
