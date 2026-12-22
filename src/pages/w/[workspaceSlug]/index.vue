<script setup>
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import MercbotAvatar from "@/components/mercbot/MercbotAvatar.vue";
import MercbotIntro from "@/components/mercbot/MercbotIntro.vue";
import MercbotShell from "@/components/mercbot/MercbotShell.vue";
import MercbotShellLoading from "@/components/mercbot/MercbotShellLoading.vue";
import extensions from "@/components/mercbot/extensions.js";
import { beforeShell, showsIntroSlides } from "@/components/mercbot/shellChat.js";
import { shellPreferences } from "@/components/mercbot/shellPreferences.js";
import { BRAND_ORANGE } from "@/theme/palettes.js";
import { SPECIAL_SHAPE } from "@/components/mercbot/avatarShapes.js";
import { chatsApi } from "@/components/mercbot/chatsApi.js";
import { noteWelcomeChat } from "@/components/mercbot/amazingWelcome.js";
import { saidByServer } from "@/components/mercbot/accountApi.js";
import { useHomes } from "@/components/mercbot/homesApi.js";
import { takeBrowserTimeZone } from "@/components/mercbot/browserTimeZone.js";

// A person's first visit to a home (plan 4.1): with no chats yet, their welcome chat is made, their direct chat with the
// home's main bot (POST /chats/welcome, which makes the main bot too in a new home), then the intro slides when this is
// their first home and the copy hasn't first-run screens of its own (D-142), and a short pause on Mercbot's face, the
// shell opening on the welcome chat. Anyone who has chats besides the home's everyone chat, which is theirs from the
// moment they join (D-294), goes straight to the shell. The shell waits, on the loading surface, for what the copy reads
// before it (extensions.js beforeShell), read alongside the chats.
const phase = ref("loading");
const chats = ref([]);
const sections = ref([]);
// How many archived chats the person is in: the list leaves them out, and the shell reads them when shown.
const archivedCount = ref(0);
// Why the chats couldn't be read (the shared rule), said on the loading surface with Try again; "" while none failed.
const loadFailed = ref("");
// The home's main bot as it is made: Mercbot's own cloud in its orange, the logo (mainBot.js MAIN_BOT, D-44).
const firstBot = { name: "Mercbot", color: BRAND_ORANGE, shape: SPECIAL_SHAPE.id };
const { load: loadHomes } = useHomes();
let ready = Promise.resolve();
// The welcome chat, which the shell opens on: the everyone chat comes first in the list (D-294).
let welcomeChatId = "";
const router = useRouter();

async function readList() {
  const listed = await chatsApi.list({ hidden: true });
  chats.value = listed.chats;
  sections.value = listed.sections;
  archivedCount.value = listed.archivedCount;
}

async function load() {
  loadFailed.value = "";
  ready = beforeShell(extensions);
  try {
    await readList();
    if (chats.value.some((chat) => !chat.everyone) || archivedCount.value) {
      await ready;
      phase.value = "shell";
      return;
    }
    const welcomed = (await chatsApi.welcome())?.chat;
    welcomeChatId = String(welcomed?.id ?? "");
    noteWelcomeChat(welcomed);
    // A new home of someone who already has one skips the slides (D-36), as does a copy with its own (D-142) and amazing
    // mode (D-322).
    if (showsIntroSlides((await loadHomes()).length, extensions, shellPreferences.mode)) phase.value = "intro";
    else await enter();
  } catch (error) {
    loadFailed.value = saidByServer(error, "Your chats didn't load.");
  }
}

// After the slides: Mercbot's face a moment, then the shell on the welcome chat.
async function enter() {
  phase.value = "transition";
  try {
    await Promise.all([readList(), ready, new Promise((resolve) => setTimeout(resolve, 2000))]);
    await openWelcomeChat();
    phase.value = "shell";
  } catch (error) {
    phase.value = "loading";
    loadFailed.value = saidByServer(error, "Your chats didn't load.");
  }
}

// The address names the welcome chat, unless it already names a chat (a link the person followed here).
async function openWelcomeChat() {
  const query = router?.currentRoute.value.query ?? {};
  if (welcomeChatId && !query.chat) await router.replace({ query: { ...query, chat: welcomeChatId } });
}

onMounted(() => {
  load();
  // Where nobody chose a time zone, the home's apps and the account take the person's (D-140), without holding the page.
  takeBrowserTimeZone();
});
</script>

<template>
  <MercbotShell v-if="phase === 'shell'" :initial-chats="chats" :initial-sections="sections" :initial-archived-count="archivedCount" />
  <MercbotIntro v-else-if="phase === 'intro'" @finish="enter" />
  <div v-else-if="phase === 'transition'" class="mb-first-run">
    <div class="mb-first-run__avatar"><MercbotAvatar :bot="firstBot" :size="74" /></div>
  </div>
  <MercbotShellLoading v-else label="Loading your chats…" :problem="loadFailed" @retry="load" />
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
</style>
