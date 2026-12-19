<route lang="json">
{
  "meta": {
    "guard": {
      "policy": "public"
    },
    "jskit": {
      "surface": "start"
    }
  }
}
</route>

<script setup>
import { onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import MercbotFirstHome from "@/components/mercbot/MercbotFirstHome.vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import MercbotShellLoading from "@/components/mercbot/MercbotShellLoading.vue";
import { saidByServer } from "@/components/mercbot/accountApi.js";
import { lastHome } from "@/components/mercbot/homeApi.js";
import { useHomes } from "@/components/mercbot/homesApi.js";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";

// Mercbot's main address: the person goes to the home they used last, or their first one (D-36). Nobody reaches it
// signed out: the copy's key opens it, and signs the person in (D-81). A copy built on Mercbot that has people sign in
// replaces this page with its own. The installed app's Files quick action (?go=files, D-133) goes on to that home's
// Files page, every other address into the home. With no home yet, the person makes their first one here (D-295): its
// address, for good, and its name (MercbotFirstHome.vue), and goes into it.
const paths = usePaths();
const router = useRouter();
const route = useRoute();
const { load } = useHomes();
const state = ref("loading");
// Why the homes couldn't be read (the shared rule), said with Try again.
const problem = ref("");

async function open() {
  state.value = "loading";
  try {
    const homes = await load({ fresh: true });
    const target = homes.find((home) => home.slug === lastHome()) || homes[0];
    if (target) enter(target);
    else state.value = "none";
  } catch (error) {
    problem.value = saidByServer(error, "Your homes didn't load.");
    state.value = "error";
  }
}

// ?go=files goes on to the home's Files page; every other address carries on into the home with its query, a shared
// bot's link (?template=) too, whose preview opens there.
function enter(home) {
  const { go, ...rest } = route.query;
  const params = { workspaceSlug: home.slug };
  if (go === "files") router.replace({ path: paths.page("/files", { surface: "home", params }), query: rest });
  else router.replace({ path: paths.page("/", { surface: "home", params }), query: route.query });
}

onMounted(open);
</script>

<template>
  <MercbotShellLoading v-if="state === 'loading'" label="Loading your homes…" />
  <MercbotFirstHome v-else-if="state === 'none'" @made="enter" />
  <main v-else class="mb-landing">
    <section class="mb-landing__card">
      <p class="mb-landing__title" role="alert">{{ problem }}</p>
      <MercbotPill tone="dark" @click="open">Try again</MercbotPill>
    </section>
  </main>
</template>
<style scoped>
.mb-landing {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  padding: 24px;
  background: rgb(var(--v-theme-background));
}

.mb-landing__card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  max-width: 380px;
  padding: 24px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
}

.mb-landing__title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
}
</style>
