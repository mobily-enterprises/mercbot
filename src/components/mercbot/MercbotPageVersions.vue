<script setup>
import { computed, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { errorText } from "@/components/apps/appsApi.js";
import { whenText } from "@/components/apps/appRuntime.js";
import { pagesApi } from "./filesApi.js";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";

// A page's versions (D-63, D-74), as views have them: every save, change and restore is kept, newest
// first and numbered, a page at a time, Older versions adding the next page under the list while older ones follow, and
// Restore, once its question is agreed to, brings an earlier one back as the newest. Its link, if it has one, stays the
// same. A Restore is sent once: its button says Restoring… and is pending (v-pending) until the answer, and the others wait for it. Mercbot's
// dialog frame (docs/ui-style.md, section 6) holds them, the list's shape showing while it's read (section 9).
const open = defineModel({ type: Boolean, default: false });
const props = defineProps({
  botId: { type: String, required: true },
  // The chat whose folder holds it, or null (MercbotPageFrame).
  chatId: { type: String, default: null },
  path: { type: String, required: true },
  title: { type: String, required: true },
  botName: { type: String, default: "The bot" },
  me: { type: String, default: "" }
});
const emit = defineEmits(["restored"]);

const versions = ref(null);
// Whether older versions than those listed follow, and whether the next page is being read.
const more = ref(false);
const readingOlder = ref(false);
const problem = ref("");
// The first page couldn't be read: Try again (`retry`) reads it again, its shape showing meanwhile.
const loadFailed = ref(false);
// The version being restored, by id, or "".
const restoring = ref("");
const restoreLabel = (version) => (restoring.value === version.id ? "Restoring…" : "Restore");
// The version Restore was pressed on, while its question is asked, as a view's Versions asks (ViewActions.vue).
const asking = ref(null);
const askingOpen = computed({
  get: () => Boolean(asking.value),
  set: (now) => {
    if (!now) asking.value = null;
  }
});
const askRestore = (version) => {
  asking.value = version;
};

function label(version) {
  if (version.kind === "restore") return version.userId && version.userId === props.me ? "Restored by you" : "Restored";
  return version.kind === "edit" ? `Changed by ${props.botName}` : `Saved by ${props.botName}`;
}

/** The first page, newest first. */
function shown(page) {
  versions.value = page.versions;
  more.value = page.more === true;
}

async function load() {
  problem.value = "";
  loadFailed.value = false;
  try {
    shown(await pagesApi.versions(props.botId, props.path, props.chatId));
  } catch (error) {
    versions.value = [];
    more.value = false;
    problem.value = errorText(error, "The versions couldn't load.");
    loadFailed.value = true;
  }
}
function retry() {
  versions.value = null;
  return load();
}

/** Older versions: the next page, read before the last one shown, under the list. */
async function older() {
  if (readingOlder.value || !versions.value?.length) return;
  readingOlder.value = true;
  problem.value = "";
  try {
    const page = await pagesApi.versions(props.botId, props.path, props.chatId, versions.value.at(-1).id);
    versions.value = [...versions.value, ...page.versions];
    more.value = page.more === true;
  } catch (error) {
    problem.value = errorText(error, "The older versions couldn't load.");
  } finally {
    readingOlder.value = false;
  }
}
watch(open, (now) => {
  if (now) load();
}, { immediate: true });

async function restore(version) {
  if (restoring.value) return;
  restoring.value = version.id;
  problem.value = "";
  try {
    shown(await pagesApi.restore(props.botId, props.path, version.id, props.chatId));
    emit("restored");
  } catch (error) {
    problem.value = errorText(error, "That version couldn't be restored.");
  } finally {
    restoring.value = "";
  }
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="`Versions of ${title}`" :width="480" @close="open = false">
    <div v-if="!versions" aria-busy="true"><v-skeleton-loader type="list-item-two-line@3" class="mb-versions__loading" aria-hidden="true" /></div>
    <p v-else-if="!versions.length && !problem" class="mb-versions__empty">This page has no saved versions yet.</p>
    <v-list v-else density="compact" class="mb-versions__list">
      <v-list-item
        v-for="version in versions"
        :key="version.id"
        :title="`Version ${version.number} · ${label(version)}${version.current ? ' (showing)' : ''}`"
        :subtitle="whenText(version.at)"
      >
        <template #append>
          <v-btn v-if="!version.current" v-pending="Boolean(restoring)" variant="text" size="small" @click="askRestore(version)">{{ restoreLabel(version) }}</v-btn>
        </template>
      </v-list-item>
    </v-list>
    <v-btn v-if="versions && more" v-pending="readingOlder" variant="text" size="small" @click="older">{{ readingOlder ? "Reading…" : "Older versions" }}</v-btn>
    <p v-if="problem" class="mb-versions__problem" role="alert">{{ problem }}</p>
    <v-btn v-if="loadFailed" variant="text" size="small" class="mt-1" @click="retry">Try again</v-btn>
    <MercbotConfirmDialog
      v-model="askingOpen"
      :title="`Restore version ${asking?.number ?? ''}?`"
      text="It becomes a new live version; nothing is lost."
      confirm-label="Restore"
      :danger="false"
      @confirm="restore(asking)"
    />
    <template #actions>
      <MercbotPill @click="open = false">Close</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-versions__loading,
.mb-versions__list {
  background: transparent;
}

.mb-versions__list {
  margin: 0 -8px;
  padding: 0;
}

.mb-versions__empty {
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-versions__problem {
  margin: 8px 0 0;
  font-size: 13px;
  color: rgb(var(--v-theme-error));
}
</style>
