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
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import MercbotShellLoading from "@/components/mercbot/MercbotShellLoading.vue";
import { lastHome } from "@/components/mercbot/homeApi.js";
import { useHomes } from "@/components/mercbot/homesApi.js";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { config } from "../../config/public.js";

// Mercbot's main address: the person goes to the home they used last, or their first one (D-36). Nobody reaches it
// signed out: the copy's key opens it, and signs the person in (D-81). A copy built on Mercbot that has people sign in
// replaces this page with its own. The installed app's Files quick action (?go=files, D-133) goes on to that home's
// Files page, every other address into the home.
const paths = usePaths();
// Without invitations (a person's own copy), a first home is made as Mercbot opens with its key: nobody invites anyone.
const invitations = config.workspaceInvitations.enabled === true;
const router = useRouter();
const route = useRoute();
const { load } = useHomes();
const state = ref("loading");

async function open() {
  state.value = "loading";
  try {
    const homes = await load({ fresh: true });
    const target = homes.find((home) => home.slug === lastHome()) || homes[0];
    if (!target) {
      state.value = "none";
      return;
    }
    // ?go=files goes on to the home's Files page; every other address carries on into the home with its query, a shared
    // bot's link (?template=) too, whose preview opens there.
    const { go, ...rest } = route.query;
    const params = { workspaceSlug: target.slug };
    if (go === "files") router.replace({ path: paths.page("/files", { surface: "home", params }), query: rest });
    else router.replace({ path: paths.page("/", { surface: "home", params }), query: route.query });
  } catch {
    state.value = "error";
  }
}

onMounted(open);
</script>

<template>
  <MercbotShellLoading v-if="state === 'loading'" label="Loading your homes…" />
  <main v-else class="mb-landing">
    <section class="mb-landing__card">
      <template v-if="state === 'none'">
        <p class="mb-landing__title">You're not in any home yet</p>
        <p v-if="invitations" class="mb-landing__text">Ask someone in a home to invite you: their invitation brings you into it.</p>
        <p v-else class="mb-landing__text">Mercbot makes your first home as it opens. Open it again with <code>mercbot open</code> on this computer.</p>
      </template>
      <template v-else>
        <p class="mb-landing__title">Mercbot couldn't load your homes</p>
        <MercbotPill tone="dark" @click="open">Try again</MercbotPill>
      </template>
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

.mb-landing__text {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
