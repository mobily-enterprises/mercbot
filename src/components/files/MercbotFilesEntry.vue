<script setup>
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import MercbotSidebarRow from "../mercbot/MercbotSidebarRow.vue";

// The Files entry in the sidebar (D-47): the home's files page. `row` makes it the Home files row under BotApp Center, a
// full-width row like a chat's; `rail` an icon in the compact rail.
defineProps({
  rail: { type: Boolean, default: false },
  row: { type: Boolean, default: false }
});
const paths = usePaths();
const route = useRoute();
const router = useRouter();
const here = computed(() => route.path.startsWith(paths.page("/files")));
</script>

<template>
  <MercbotSidebarRow v-if="row" label="Home files" name="Home files" :selected="here" class="mb-files-entry__link" @click="router.push(paths.page('/files'))">
    <v-icon icon="$folder" size="24" />
  </MercbotSidebarRow>
  <div v-else class="mb-files-entry" :class="{ 'mb-files-entry--rail': rail }">
    <v-btn :to="paths.page('/files')" variant="text" :prepend-icon="rail ? undefined : '$folder'" :icon="rail" :block="!rail" class="mb-files-entry__link" aria-label="Home files">
      <!-- In the rail its icon is its content: an icon button's words, even none, take the place of its icon prop. -->
      <v-icon v-if="rail" icon="$folder" />
      <template v-else>Home files</template>
    </v-btn>
  </div>
</template>

<style scoped>
.mb-files-entry {
  display: flex;
  flex-direction: column;
  padding: 4px 8px 0;
}
.mb-files-entry--rail {
  align-items: center;
}
.mb-files-entry__link {
  justify-content: flex-start;
  text-transform: none;
  letter-spacing: normal;
}
</style>
