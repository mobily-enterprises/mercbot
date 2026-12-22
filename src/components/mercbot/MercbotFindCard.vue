<script setup>
import { computed, ref, watch } from "vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotChatAvatar from "./MercbotChatAvatar.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPluginLogo from "./MercbotPluginLogo.vue";
import MercbotSceneThumb from "./MercbotSceneThumb.vue";
import AppTile from "../apps/AppTile.vue";
import { askLine, findGroups, placeLook } from "./findCard.js";
import { initialsOf } from "./messageAuthors.js";
import { QUIET_SCENE } from "./roomScenes.js";
import { usePaletteSources } from "./usePaletteSources.js";

// The Find card (amazing mode, plan item 39, design P12), on the shared frame, so a card in the chat: one field over the
// home's rooms, apps, files and people and bots, found as the search palette finds them (findCard.js over
// paletteEntries.js, read through usePaletteSources.js), grouped by kind and each drawn as the place it is (a room's
// scene in small, a corner, a den's bot, an app's bubble or logo, a file's icon, a figure). Before anything is typed, the
// person's recent places. A place picked goes up as `pick` (the palette's row), for the shell's one dispatcher to take
// the person there; Enter picks the first. When nothing matches, Ask Mercbot starts the composer with "Find …" (`ask`).
// It opens searching for `query` (the menu's Find anything opens it empty; Mercbot's show_card find with words).
const props = defineProps({
  open: { type: Boolean, required: true },
  query: { type: String, default: "" },
  chats: { type: Array, default: () => [] },
  // The home's public rooms the person isn't in: found by name, opening one joins it (D-125).
  publicRooms: { type: Array, default: () => [] },
  bots: { type: Array, default: () => [] },
  people: { type: Array, default: () => [] },
  me: { type: String, default: "" }
});
const emit = defineEmits(["close", "pick", "ask"]);

const typed = ref(props.query);
const shows = computed(() => props.open);
const { apps, botApps, archivedFound, files, searching, searchProblem, readApps, retry } = usePaletteSources({ open: shows, query: typed, only: "files" });
// Opened, or asked again for other words while open (show_card find): searching for them, the apps read afresh.
watch(() => [props.open, props.query], ([open]) => {
  if (!open) return;
  typed.value = props.query;
  readApps();
}, { immediate: true });

const groups = computed(() => findGroups({
  query: typed.value,
  me: props.me,
  chats: [...props.chats, ...archivedFound.value.filter((archived) => !props.chats.some((chat) => String(chat.id) === String(archived.id)))],
  publicRooms: props.publicRooms,
  bots: props.bots,
  people: props.people,
  apps: apps.value,
  botApps: botApps.value,
  files: files.value
}));
const places = computed(() => groups.value.flatMap((group) => group.entries));
const asked = computed(() => typed.value.trim());
// Nothing found, once the server's search has answered too, and nothing that couldn't be searched.
const nothingFound = computed(() => Boolean(asked.value) && !places.value.length && !searching.value && !searchProblem.value);
// While files are searched and nothing else matches, placeholder rows show.
const loading = computed(() => searching.value && !places.value.length);

function onKeydown(event) {
  if (event.key !== "Enter") return;
  event.preventDefault();
  if (places.value.length) emit("pick", places.value[0]);
}
</script>

<template>
  <MercbotDialogFrame :open="open" title="Find anything" :width="560" :frame="{ class: 'mb-find-card' }" @close="emit('close')">
    <v-text-field
      v-model="typed"
      autofocus
      aria-label="Find a room, app, file or person"
      placeholder="A room, app, file or person"
      prepend-inner-icon="$search"
      variant="outlined"
      hide-details
      @keydown="onKeydown"
    />
    <p v-if="nothingFound" class="mb-find-card__said" role="status">Nothing matches “{{ asked }}”.</p>
    <p v-else-if="!places.length && !loading && !searchProblem" class="mb-find-card__said">Type the name of a room, an app, a file or someone.</p>
    <section v-for="group in groups" v-show="group.entries.length" :key="group.id" class="mb-find-card__group">
      <h3 class="mb-find-card__heading">{{ group.title }}</h3>
      <ul class="mb-find-card__places">
        <li v-for="entry in group.entries" :key="entry.key">
          <button type="button" class="mb-find-card__place" @click="emit('pick', entry)">
            <span class="mb-find-card__lead" :class="`mb-find-card__lead--${placeLook(entry)}`" aria-hidden="true">
              <MercbotSceneThumb v-if="placeLook(entry) === 'scene'" :title="entry.title" />
              <MercbotSceneThumb v-else-if="placeLook(entry) === 'quiet'" :title="entry.title" :scene="QUIET_SCENE" />
              <MercbotChatAvatar v-else-if="placeLook(entry) === 'den'" :chat="entry.chat" :me="me" :size="40" still />
              <AppTile v-else-if="entry.kind === 'botApp'" :icon="entry.app.icon" :color="entry.app.color" :picture="entry.app.picture" :size="40" />
              <MercbotPluginLogo v-else-if="entry.kind === 'app'" :plugin="entry.plugin" :size="40" />
              <MercbotAvatar v-else-if="entry.kind === 'bot'" :bot="entry.bot" :size="40" still />
              <span v-else-if="entry.kind === 'person'" class="mb-find-card__initials">{{ initialsOf(entry.person.name) }}</span>
              <v-icon v-else :icon="entry.icon" size="22" />
            </span>
            <span class="mb-find-card__text">
              <span class="mb-find-card__name">{{ entry.title }}</span>
              <span v-if="entry.secondary" class="mb-find-card__secondary">{{ entry.secondary }}</span>
            </span>
            <span v-if="entry.tag" class="mb-find-card__tag">{{ entry.tag }}</span>
          </button>
        </li>
      </ul>
    </section>
    <ul v-if="loading" class="mb-find-card__places" aria-hidden="true">
      <li v-for="index in 3" :key="index" class="mb-find-card__place mb-find-card__skeleton">
        <span class="mb-find-card__lead" />
        <span class="mb-find-card__bar" :style="{ width: `${[46, 62, 38][index - 1]}%` }" />
      </li>
    </ul>
    <p v-if="searchProblem" class="mb-find-card__problem" role="alert">
      {{ searchProblem }}
      <v-btn variant="text" @click="retry()">Try again</v-btn>
    </p>
    <v-chip v-if="nothingFound" class="mb-find-card__ask" prepend-icon="$chat" @click="emit('ask', askLine(asked))">Ask Mercbot</v-chip>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-find-card__said {
  margin: 12px 0 0;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-find-card__group {
  margin-top: 16px;
}

.mb-find-card__heading {
  margin: 0 0 4px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  font-weight: 600;
}

.mb-find-card__places {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A place: its picture, its name and where it is, a whole row to tap (at least 56px tall). */
.mb-find-card__place {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  padding: 8px;
  border: 0;
  border-radius: 12px;
  background: none;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.mb-find-card__place:hover {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-find-card__place:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-find-card__lead {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface-variant));
}

/* A room and a corner: their scene in small, a little window onto the place. */
.mb-find-card__lead--scene,
.mb-find-card__lead--quiet {
  width: 64px;
}

.mb-find-card__lead--scene :deep(svg),
.mb-find-card__lead--quiet :deep(svg) {
  width: 100%;
  height: 100%;
}

.mb-find-card__lead--den,
.mb-find-card__lead--bot,
.mb-find-card__lead--botApp,
.mb-find-card__lead--app {
  background: none;
}

.mb-find-card__initials {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
  font-weight: 600;
}

.mb-find-card__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.mb-find-card__name,
.mb-find-card__secondary {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-find-card__name {
  font-weight: 600;
}

.mb-find-card__secondary {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.mb-find-card__tag {
  flex: none;
  padding: 0 8px;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 11px;
  line-height: 18px;
}

.mb-find-card__skeleton {
  cursor: default;
}

.mb-find-card__bar {
  display: block;
  height: 12px;
  border-radius: 4px;
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-find-card__problem {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 12px 0 0;
  color: rgb(var(--v-theme-error));
}

.mb-find-card__ask {
  margin-top: 12px;
}
</style>
