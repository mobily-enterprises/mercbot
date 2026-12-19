<script setup>
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import MercbotNewHomeDialog from "@/components/mercbot/MercbotNewHomeDialog.vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import { saidByServer } from "@/components/mercbot/accountApi.js";
import { homeInitial, homeTileStyle, roleLabel, useHomes } from "@/components/mercbot/homesApi.js";

// Your account → Your homes (D-36, D-306): every home the person is in, each with its tile, its name and their role in it
// (Owner, Admin or Member; an owner's says they own it), and Open, which goes to it; then Make a new home, the home
// switcher's New home (MercbotNewHomeDialog.vue), which goes to the home it makes. The homes are the home switcher's
// list, read once from JSKIT's workspaces (homesApi.js), never one read per home. Until they're read the card holds
// their place; a list that couldn't be read says so there and why (the shared rule), with Try again. Someone in no home is told so, with Make a
// new home beside it.
const router = useRouter();
const paths = usePaths();
const { homes, load } = useHomes();
const failed = ref("");
const newHome = ref(false);

async function read() {
  failed.value = "";
  try {
    await load({ fresh: true });
  } catch (error) {
    failed.value = saidByServer(error, "Your homes didn't load.");
  }
}
onMounted(read);

/** What the person is in `home`: their role, and for its owner that they own it. */
const roleIn = (home) => (home.role === "owner" ? `${roleLabel(home.role)} · You own this home` : roleLabel(home.role));

function open(home) {
  router.push(paths.page("/", { surface: "home", params: { workspaceSlug: home.slug } }));
}
</script>

<template>
  <div v-if="failed" class="mb-set-card">
    <div class="mb-set-row">
      <span class="mb-set-row__text"><span class="mb-set-row__description">{{ failed }}</span></span>
      <MercbotPill @click="read">Try again</MercbotPill>
    </div>
  </div>
  <div v-else-if="!homes" class="mb-set-card" aria-busy="true" aria-label="Loading your homes">
    <v-skeleton-loader v-for="row in 2" :key="row" type="list-item-two-line" class="mb-set-row" />
  </div>
  <div v-else-if="!homes.length" class="mb-set-card">
    <div class="mb-set-row">
      <span class="mb-set-row__text"><span class="mb-set-row__label">You're not in any home yet</span></span>
      <MercbotPill tone="dark" @click="newHome = true">Make a new home</MercbotPill>
    </div>
  </div>
  <template v-else>
    <ul class="mb-set-card mb-account-homes" aria-label="Your homes">
      <li v-for="home in homes" :key="home.id" class="mb-set-row">
        <span class="mb-account-homes__tile" :style="homeTileStyle(home)" aria-hidden="true">{{ homeInitial(home) }}</span>
        <span class="mb-set-row__text">
          <span class="mb-set-row__label mb-account-homes__name">{{ home.name }}</span>
          <span class="mb-set-row__description">{{ roleIn(home) }}</span>
        </span>
        <MercbotPill :aria-label="`Open ${home.name}`" @click="open(home)">Open</MercbotPill>
      </li>
    </ul>
    <MercbotPill @click="newHome = true"><v-icon icon="$add" size="16" />Make a new home</MercbotPill>
  </template>
  <MercbotNewHomeDialog v-model:open="newHome" />
</template>

<style scoped>
.mb-account-homes {
  margin-top: 0;
  padding: 0;
  list-style: none;
}

.mb-account-homes__tile {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
}

.mb-account-homes__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
