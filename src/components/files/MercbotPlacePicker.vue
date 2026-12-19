<script setup>
import { computed, ref, shallowRef, watch } from "vue";
import { fileKind, filesApi, formatSize } from "../mercbot/filesApi.js";
import { saidByServer } from "../mercbot/accountApi.js";
import MercbotDialogFrame from "../mercbot/MercbotDialogFrame.vue";
import MercbotPill from "../mercbot/MercbotPill.vue";
import { nameOf, pickerAction, pickerLabel, pickerRefusal, useFolderListing, usePlaceSearch } from "./filePlaces.js";

// The one place picker (D-47): a place, then a folder in it, for Copy to… and Move to… ("Copy here", "Move here"), or,
// for Add from files in a chat's message box, files in any place ("Add 2 files"), with Find for a folder's files older
// than the newest 300 the server lists. It only chooses; whoever opened it
// copies or moves (useFileTransfer). It is the shared dialog frame (MercbotDialogFrame.vue), full screen on a phone, which
// gives the focus back to what opened it.
const open = defineModel({ type: Boolean, default: false });
const props = defineProps({
  // "copy", "move" or "add".
  mode: { type: String, required: true },
  // The places, as filePlaces.js orders them; null while they load.
  places: { type: Array, default: null },
  // The place it opens at (a key), else the first one offered.
  start: { type: String, default: "" },
  // What's being copied or moved, from which place: its path and the place's key.
  path: { type: String, default: "" },
  from: { type: String, default: "" },
  // A place not offered (Add from files leaves out the chat it adds to).
  exclude: { type: String, default: "" },
  // Whether the person has older chats than the places list, found by name (`search`, filePlaces.js useFilePlaces).
  more: { type: Boolean, default: false }
});
const emit = defineEmits(["choose", "search"]);

// Older chats are found by name, on the server, as the person types.
const placeSearch = usePlaceSearch((text) => emit("search", text));

const { at, current, failure, crumbs, go, reload } = useFolderListing();
const placeKey = ref("");
// Files chosen to add, from any place: { item, path, size, key }.
const chosen = ref([]);

const adding = computed(() => props.mode === "add");
// The place open stays offered when the places read again leave it out (a search for an older room or chat), so it stays
// chosen and choosing it still says where.
const offered = computed(() => {
  const listed = (props.places || []).filter((item) => item.key !== props.exclude);
  const kept = at.value?.item;
  return kept && kept.key === placeKey.value && !listed.some((item) => item.key === kept.key) ? [...listed, kept] : listed;
});
const place = computed(() => offered.value.find((item) => item.key === placeKey.value) || null);
const heading = computed(() => {
  if (adding.value) return "Add from files";
  return `${props.mode === "copy" ? "Copy" : "Move"} ${nameOf(props.path)} to…`;
});
// Add from files in a folder the server listed only the newest 300 files of (`left`, `partial`): Find searches the whole
// folder on the server, by name, once the person pauses typing, so an older file can be added too; only the latest
// search's answer counts, and only for the folder it was for.
const olderLeft = computed(() => adding.value && Boolean(current.value?.left || current.value?.partial));
const found = shallowRef(null);
let findRead = 0;
const findText = usePlaceSearch(async (typed) => {
  const words = typed.trim();
  const read = ++findRead;
  if (!words || !at.value) {
    found.value = null;
    return;
  }
  const { item, folder } = at.value;
  try {
    const listing = await filesApi.list(item.botId, folder, item.chat, words);
    if (read === findRead) found.value = { words, folder, listing };
  } catch (error) {
    if (read === findRead) found.value = { words, folder, failed: error };
  }
});
watch(at, () => {
  findText.value = "";
});
// The answer for what's typed now in the folder open, or null while it's on its way (or nothing is typed).
const finding = computed(() => {
  const words = findText.value.trim();
  return words && found.value?.words === words && found.value.folder === at.value?.folder ? found.value : null;
});
const folders = computed(() => (current.value?.entries || []).filter((entry) => entry.folder));
const files = computed(() => (adding.value ? (finding.value?.listing || current.value)?.entries.filter((entry) => !entry.folder) || [] : []));
// What the foot says of the files left out: the folder's older ones, or the older matches of a search.
const leftOut = computed(() => {
  if (!olderLeft.value) return "";
  if (finding.value?.failed) return saidByServer(finding.value.failed, "The whole folder couldn't be searched just now. Try again in a moment.");
  const listing = finding.value?.listing || (findText.value.trim() ? null : current.value);
  if (!listing) return "";
  if (finding.value && !files.value.length) return `No file in this folder matches “${finding.value.words}”.`;
  if (listing.partial) return "This folder has more than 5,000 files; the newest 300 of the first 5,000 found are shown.";
  if (!listing.left) return "";
  return finding.value ? `The newest 300 that match are shown; ${listing.left} older ones aren't.` : `The newest 300 are shown; ${listing.left} older ones aren't. Find searches them all.`;
});

const refusal = computed(() => (adding.value || !place.value || !at.value
  ? ""
  : pickerRefusal({ mode: props.mode, item: place.value, folder: at.value.folder, from: props.from, path: props.path })));
const actionLabel = computed(() => pickerAction(props.mode, chosen.value.length));
const ready = computed(() => (adding.value ? chosen.value.length > 0 : Boolean(place.value && current.value) && !refusal.value));

function choosePlace(key) {
  placeKey.value = key;
  if (place.value) go(place.value);
}

// Each time it opens: at its start place (or the first offered) and with nothing chosen. Watched one by one, so a places
// list read again while it's open (an upload's news) is not an opening, and never takes the person back from their choice.
watch([() => open.value, () => Boolean(props.places)], ([isOpen, loaded]) => {
  if (!isOpen || !loaded) return;
  chosen.value = [];
  const first = offered.value.find((item) => item.key === props.start) || offered.value[0];
  if (first) choosePlace(first.key);
}, { immediate: true });

const fileKey = (entry) => `${placeKey.value} ${entry.path}`;
const isChosen = (entry) => chosen.value.some((file) => file.key === fileKey(entry));
function toggle(entry) {
  chosen.value = isChosen(entry)
    ? chosen.value.filter((file) => file.key !== fileKey(entry))
    : [...chosen.value, { key: fileKey(entry), item: place.value, path: entry.path, size: entry.size }];
}

function choose() {
  emit("choose", adding.value ? { files: chosen.value } : { to: place.value, folder: at.value.folder });
  open.value = false;
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="heading" @close="open = false">
    <div class="mb-picker mb-picker__body">
      <div v-if="!places" class="mb-picker__skeleton" aria-hidden="true" />
      <template v-else>
        <v-text-field
          v-if="more"
          v-model="placeSearch"
          label="Find a room or chat"
          prepend-inner-icon="$search"
          variant="outlined"
          density="compact"
          hide-details
          clearable
        />
        <!-- readable-check: allow selection-field - data: the places the browser already read, by key -->
        <v-select
          :model-value="placeKey"
          :items="offered"
          :item-title="pickerLabel"
          item-value="key"
          label="Place"
          variant="outlined"
          density="comfortable"
          hide-details
          @update:model-value="choosePlace"
        />
        <nav class="mb-picker__crumbs" aria-label="Folders">
          <template v-for="(crumb, index) in crumbs" :key="crumb.path">
            <v-icon v-if="index" icon="$chevronRight" size="14" class="mb-picker__sep" />
            <button type="button" class="mb-picker__crumb" :class="{ 'mb-picker__crumb--here': crumb.path === at?.folder }" :aria-current="crumb.path === at?.folder ? 'location' : undefined" @click="go(place, crumb.path)">{{ crumb.label }}</button>
          </template>
        </nav>
        <v-text-field
          v-if="current && olderLeft"
          v-model="findText"
          type="search"
          :label="`Find in ${crumbs.at(-1)?.label}`"
          prepend-inner-icon="$search"
          variant="outlined"
          density="compact"
          hide-details
        />
        <v-alert v-if="failure" type="error" variant="tonal" density="compact" role="alert">
          {{ saidByServer(failure, "The folder couldn't load.") }}
          <template #append><v-btn size="small" variant="text" @click="reload">Try again</v-btn></template>
        </v-alert>
        <div v-else-if="!current" class="mb-picker__skeleton" aria-hidden="true" />
        <p v-else-if="!folders.length && !files.length" class="mb-picker__note">{{ adding ? "No files here." : "No folders in here." }}</p>
        <ul v-else class="mb-picker__list">
          <li v-for="entry in folders" :key="entry.path">
            <button type="button" class="mb-picker__row" @click="go(place, entry.path)">
              <v-icon icon="$folder" size="18" class="mb-picker__icon" />
              <span class="mb-picker__name">{{ nameOf(entry.path) }}</span>
              <v-icon icon="$chevronRight" size="18" class="mb-picker__icon" />
            </button>
          </li>
          <li v-for="entry in files" :key="entry.path">
            <label class="mb-picker__row">
              <v-checkbox-btn :model-value="isChosen(entry)" density="compact" :aria-label="`Add ${nameOf(entry.path)}`" @update:model-value="toggle(entry)" />
              <v-icon :icon="fileKind(entry.path).icon" size="18" class="mb-picker__icon" />
              <span class="mb-picker__name">{{ nameOf(entry.path) }}</span>
              <span class="mb-picker__meta">{{ formatSize(entry.size) }}</span>
            </label>
          </li>
        </ul>
        <p v-if="leftOut" class="mb-picker__note" role="status">{{ leftOut }}</p>
        <p v-if="refusal" class="mb-picker__note">{{ refusal }}</p>
      </template>
    </div>
    <template #actions>
      <MercbotPill @click="open = false">Cancel</MercbotPill>
      <MercbotPill tone="dark" :disabled="!ready" @click="choose">{{ actionLabel }}</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-picker__body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mb-picker__crumbs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
}

.mb-picker__crumb {
  padding: 2px 4px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: rgb(var(--v-theme-on-surface-variant));
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.mb-picker__crumb--here {
  color: rgb(var(--v-theme-on-surface));
}

.mb-picker__crumb:hover,
.mb-picker__crumb:focus-visible,
.mb-picker__row:hover,
.mb-picker__row:focus-visible {
  background: rgba(var(--v-theme-on-surface), 0.06);
}

.mb-picker__crumb:focus-visible,
.mb-picker__row:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}

.mb-picker__sep,
.mb-picker__icon {
  flex-shrink: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-picker__list {
  max-height: 320px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.mb-picker__row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.mb-picker__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-picker__meta,
.mb-picker__note {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-picker__note {
  margin: 0;
  padding: 4px 8px;
}

.mb-picker__skeleton {
  height: 160px;
  border-radius: 8px;
  background: rgba(var(--v-theme-on-surface), 0.05);
}
</style>
