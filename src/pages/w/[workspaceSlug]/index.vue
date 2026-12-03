<script setup>
import { onMounted, ref } from "vue";
import MercbotAvatar from "@/components/mercbot/MercbotAvatar.vue";
import MercbotIntro from "@/components/mercbot/MercbotIntro.vue";
import MercbotShell from "@/components/mercbot/MercbotShell.vue";
import extensions from "@/components/mercbot/extensions.js";
import { beforeShell, showsIntroSlides } from "@/components/mercbot/shellChat.js";
import { ONBOARDING_BLACK } from "@/theme/palettes.js";
import { chatsApi } from "@/components/mercbot/chatsApi.js";
import { useHomes } from "@/components/mercbot/homesApi.js";

// A person's first visit to a home (plan 4.1): with no chats yet, their welcome chat is made, their direct chat with the
// home's main bot (POST /chats/welcome, which makes the main bot too in a new home), then the intro slides when this is
// their first home and the copy hasn't first-run screens of its own (D-142), and a short pause on Mercbot's face. Anyone
// who has chats goes straight to the shell. The shell waits, on the loading surface, for what the copy reads before it
// (extensions.js beforeShell), read alongside the chats.
const phase = ref("loading");
const chats = ref([]);
const sections = ref([]);
// How many archived chats the person is in: the list leaves them out, and the shell reads them when shown.
const archivedCount = ref(0);
const loadFailed = ref(false);
const firstBot = { name: "Mercbot", color: ONBOARDING_BLACK };
const { load: loadHomes } = useHomes();
let ready = Promise.resolve();

async function readList() {
  const listed = await chatsApi.list({ hidden: true });
  chats.value = listed.chats;
  sections.value = listed.sections;
  archivedCount.value = listed.archivedCount;
}

async function load() {
  loadFailed.value = false;
  ready = beforeShell(extensions);
  try {
    await readList();
    if (chats.value.length || archivedCount.value) {
      await ready;
      phase.value = "shell";
      return;
    }
    await chatsApi.welcome();
    // A new home of someone who already has one skips the slides (D-36), as does a copy with its own (D-142).
    if (showsIntroSlides((await loadHomes()).length, extensions)) phase.value = "intro";
    else await enter();
  } catch {
    loadFailed.value = true;
  }
}

// After the slides: Mercbot's face a moment, then the shell on the welcome chat.
async function enter() {
  phase.value = "transition";
  try {
    await Promise.all([readList(), ready, new Promise((resolve) => setTimeout(resolve, 2000))]);
    phase.value = "shell";
  } catch {
    phase.value = "loading";
    loadFailed.value = true;
  }
}

onMounted(load);
</script>

<template>
  <MercbotShell v-if="phase === 'shell'" :initial-chats="chats" :initial-sections="sections" :initial-archived-count="archivedCount" />
  <MercbotIntro v-else-if="phase === 'intro'" @finish="enter" />
  <div v-else-if="phase === 'transition'" class="mb-first-run">
    <div class="mb-first-run__avatar"><MercbotAvatar :bot="firstBot" :size="74" /></div>
  </div>
  <div v-else class="mb-first-run mb-first-run--loading">
    <div class="mb-first-run__sidebar" />
    <div v-if="loadFailed" class="mb-first-run__error" role="alert">
      <p>Mercbot couldn't load your chats.</p>
      <v-btn variant="tonal" @click="load">Try again</v-btn>
    </div>
  </div>
</template>

<style scoped>
.mb-first-run {
  position: fixed;
  inset: 0;
  background: rgb(var(--v-theme-background));
}

.mb-first-run__avatar {
  position: absolute;
  top: max(0px, calc((100vh - 760px) / 2 + 222px));
  left: 50%;
  transform: translateX(-50%);
}

.mb-first-run--loading {
  display: flex;
}

.mb-first-run__sidebar {
  width: 280px;
  height: 100%;
  border-right: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-surface-container-low));
}

.mb-first-run__error {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  font-size: 14px;
}
</style>
