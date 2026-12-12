<script setup>
import { computed, nextTick, ref, useId, watch } from "vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotChatAvatar from "./MercbotChatAvatar.vue";
import MercbotTemplateTag from "./MercbotTemplateTag.vue";
import MercbotPluginLogo from "./MercbotPluginLogo.vue";
import AppTile from "../apps/AppTile.vue";
import { appsApi } from "../apps/appsApi.js";
import { botsApi } from "./botsApi.js";
import { chatsApi } from "./chatsApi.js";
import { toChatRow } from "./chatDirectory.js";
import { paletteCommands, paletteEntries } from "./paletteEntries.js";
import { pluginsApi } from "./pluginsApi.js";
import { useShellInitials } from "./shellInitials.js";
import { initialsOf } from "./messageAuthors.js";
import { useReturnFocus } from "./useReturnFocus.js";

// The search palette: the person's chats, then commands, before you type (hidden and archived chats left out); while
// typing, chats, the home's bots and people, the home's own apps (BotApps) and the apps it connects, hidden and archived
// chats, commands, routines, made files and messages, a name that starts with what was typed first (paletteEntries.js
// `score`), with the run typed in bold. A search that finds nothing says so and offers ways on: the help centre searched
// for the same words, Add bots and New room.
// No motion, nothing remembered between openings. It loads with its first opening (MercbotShell.vue): what was typed
// meanwhile (`typed`, typeAhead.js) is its search as it shows, and Enter typed then runs its first result.
const props = defineProps({
  chats: { type: Array, required: true },
  // The home's public rooms the person isn't in (the sidebar's faded rows): found by name, never listed before typing;
  // opening one joins it (D-125).
  publicRooms: { type: Array, default: () => [] },
  bots: { type: Array, default: () => [] },
  people: { type: Array, default: () => [] },
  me: { type: String, default: "" },
  settingsSections: { type: Array, default: () => [] },
  theme: { type: String, default: "system" },
  // The person's homes, each found by name and opened from here.
  homes: { type: Array, default: () => [] },
  typed: { type: Object, default: () => ({ text: "", enter: false }) }
});
const open = defineModel({ type: Boolean, default: false });
useReturnFocus(open);
const emit = defineEmits(["run"]);
const initials = useShellInitials();

const query = ref("");
const active = ref(0);
const input = ref(null);
const list = ref(null);
const apps = ref([]);
// The home's own apps (BotApps), read as the palette opens.
const botApps = ref([]);
const routines = ref([]);
// The archived chats the server found by the typed letters: the shell's list leaves them out until shown.
const archivedFound = ref([]);
const messages = ref([]);
// Files, charts and pages bots made in the person's chats, found by name before messages.
const files = ref([]);
const searching = ref(false);
// The server's search of routines, archived chats, messages and files didn't answer.
const searchFailed = ref(false);
// The apps read as it opens (connected apps and the home's own) didn't answer: read again with the next search, and said
// until one answers, so an app's name typed meanwhile never reads as matching nothing.
const appsFailed = ref(false);
// What the palette says, while something is typed, of what couldn't be searched: never that nothing matches.
const searchProblem = computed(() => {
  if (!query.value.trim()) return "";
  const failed = [...(appsFailed.value ? ["apps"] : []), ...(searchFailed.value ? ["routines, archived chats, messages and files"] : [])].join(", ");
  return failed ? `${failed[0].toUpperCase()}${failed.slice(1)} couldn't be searched just now. Try again.` : "";
});
async function readApps() {
  const [installed, own] = await Promise.all([pluginsApi.installed().catch(() => null), appsApi.list().catch(() => null)]);
  if (installed) apps.value = installed.plugins;
  if (own) botApps.value = own.apps || [];
  appsFailed.value = !installed || !own;
}

watch(open, async (value) => {
  if (!value) return;
  query.value = "";
  active.value = 0;
  messages.value = [];
  await nextTick();
  // Taken in the same turn as the focus, so no key falls between what was typed for it and its field.
  query.value = props.typed.text;
  input.value?.focus();
  if (list.value) list.value.scrollTop = 0;
  // Enter typed while it loaded runs what was found, never a way on.
  if (props.typed.enter) {
    choose(found.value[active.value]);
    return;
  }
  readApps();
}, { immediate: true });

// Routines and archived chats (from the first letter), and message text and made files (from the second), are searched
// on the server, a moment after typing stops.
let messageTimer = null;
watch(query, (text) => {
  active.value = 0;
  clearTimeout(messageTimer);
  routines.value = [];
  archivedFound.value = [];
  messages.value = [];
  files.value = [];
  searchFailed.value = false;
  // Nothing is searched for a palette that closed as it took its search (Enter typed while it loaded).
  if (!text.trim() || !open.value) {
    searching.value = false;
    return;
  }
  searching.value = true;
  messageTimer = setTimeout(async () => {
    const [found, tucked] = await Promise.all([
      botsApi.search(text.trim()).catch(() => null),
      chatsApi.archived({ q: text.trim() }).catch(() => null),
      appsFailed.value ? readApps() : null
    ]);
    if (query.value !== text) return;
    routines.value = found?.routines || [];
    archivedFound.value = (tucked?.chats || []).map(toChatRow);
    messages.value = found?.messages || [];
    files.value = found?.files || [];
    searchFailed.value = !found || !tucked;
    searching.value = false;
  }, 150);
});

const COMMANDS = computed(() => paletteCommands({ settingsSections: props.settingsSections, theme: props.theme, homes: props.homes }));

const found = computed(() => paletteEntries({
  needle: query.value.trim().toLowerCase(),
  me: props.me,
  chats: [...props.chats, ...archivedFound.value.filter((archived) => !props.chats.some((chat) => chat.id === archived.id))],
  publicRooms: props.publicRooms.filter((room) => !props.chats.some((chat) => chat.id === room.id)),
  bots: props.bots,
  people: props.people,
  commands: COMMANDS.value,
  apps: apps.value,
  botApps: botApps.value,
  routines: routines.value,
  files: files.value,
  messages: messages.value
}));

// Nothing found, once the server's search has answered too: the ways on are the rows, the help's search first.
const nothingFound = computed(() => Boolean(query.value.trim()) && !found.value.length && !searching.value && !searchProblem.value);
const waysOn = computed(() => {
  const words = query.value.trim();
  const command = (id) => COMMANDS.value.find((entry) => entry.id === id);
  return [
    { key: "help-search", kind: "command", id: "help", title: `Search the help for “${words}”`, secondary: "Help", icon: "$help", search: words },
    ...["newBot", "newChat"].map((id) => ({ key: `way-${id}`, kind: "command", ...command(id), secondary: command(id).category }))
  ];
});
const entries = computed(() => (nothingFound.value ? waysOn.value : found.value));

// For a screen reader the field is a combobox over the results; focus stays in it, and it names the row the arrows are on.
const listId = `mb-palette-${useId().replace(/[^\w-]/gu, "")}`;
const optionId = (index) => `${listId}-${index}`;
const activeId = computed(() => (entries.value[active.value] ? optionId(active.value) : undefined));

// While messages are being searched and nothing else matches, five placeholder rows show.
const loading = computed(() => searching.value && !found.value.length);
// What a search that found nothing says, as Mercbot's other searches say it.
const emptyWords = computed(() => `Nothing matches “${query.value.trim()}”.`);

// A found message shows its author's initials, as search names them (authorName: "you" for the person's own).
function messageInitials(message) {
  return message.authorName === "you" ? initials.value : initialsOf(message.authorName);
}

// The contiguous match in a title, for bold.
function parts(text) {
  const needle = query.value.trim().toLowerCase();
  const value = String(text || "");
  const at = needle ? value.toLowerCase().indexOf(needle) : -1;
  if (at === -1) return [{ text: value }];
  return [
    { text: value.slice(0, at) },
    { text: value.slice(at, at + needle.length), bold: true },
    { text: value.slice(at + needle.length) }
  ];
}

function move(step) {
  const last = entries.value.length - 1;
  active.value = Math.max(0, Math.min(last, active.value + step));
  nextTick(() => list.value?.querySelector(".mb-palette__row--active")?.scrollIntoView({ block: "nearest" }));
}

function choose(entry) {
  if (!entry) return;
  open.value = false;
  emit("run", entry);
}

function onKeydown(event) {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    move(event.key === "ArrowDown" ? 1 : -1);
  } else if (event.key === "Enter") {
    event.preventDefault();
    choose(entries.value[active.value]);
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    open.value = false;
  } else if (event.key === "Tab") {
    event.preventDefault();
  }
}
</script>

<template>
  <div v-if="open" class="mb-palette-scrim" @mousedown.self="open = false">
    <div class="mb-palette" role="dialog" aria-label="Search">
      <div class="mb-palette__field">
        <v-text-field
          ref="input"
          v-model="query"
          class="mb-palette__input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          :aria-controls="listId"
          :aria-activedescendant="activeId"
          aria-label="Search"
          placeholder="Search"
          @keydown="onKeydown"
          prepend-inner-icon="$search" variant="outlined" density="compact" hide-details
        />
      </div>
      <p v-if="nothingFound" class="mb-palette__nothing" role="status">{{ emptyWords }}</p>
      <ul :id="listId" ref="list" class="mb-palette__list" role="listbox" aria-label="Results">
        <li
          v-for="(entry, index) in entries"
          :id="optionId(index)"
          :key="entry.key"
          role="option"
          class="mb-palette__row"
          :class="{ 'mb-palette__row--active': index === active }"
          :aria-selected="index === active"
          @mousemove="active = index"
          @click="choose(entry)"
        >
          <span class="mb-palette__lead">
            <MercbotChatAvatar v-if="entry.kind === 'chat'" :chat="entry.chat" :me="me" :size="20" still />
            <MercbotAvatar v-else-if="entry.kind === 'bot'" :bot="entry.bot" :size="20" still />
            <span v-else-if="entry.kind === 'person'" class="mb-palette__person">{{ initialsOf(entry.person.name) }}</span>
            <AppTile v-else-if="entry.kind === 'botApp'" :icon="entry.app.icon" :color="entry.app.color" :picture="entry.app.picture" :size="20" />
            <MercbotPluginLogo v-else-if="entry.kind === 'app'" :plugin="entry.plugin" :size="20" />
            <span v-else-if="entry.kind === 'routine'" class="mb-palette__clock"><v-icon icon="$schedule" size="12" /></span>
            <span v-else-if="entry.kind === 'message'" class="mb-palette__person">{{ messageInitials(entry.message) }}</span>
            <span v-else class="mb-palette__icon"><v-icon :icon="entry.icon" size="13" /></span>
          </span>
          <span class="mb-palette__text">
            <span class="mb-palette__title">
              <span class="mb-palette__title-text">
                <template v-for="(part, partIndex) in parts(entry.title)" :key="partIndex">
                  <b v-if="part.bold">{{ part.text }}</b><template v-else>{{ part.text }}</template>
                </template>
              </span>
              <MercbotTemplateTag v-if="entry.kind === 'bot'" :bot="entry.bot" :tooltip="false" />
            </span>
            <span v-if="entry.secondary || entry.category" class="mb-palette__secondary">{{ entry.secondary || entry.category }}</span>
          </span>
          <span v-if="entry.tag" class="mb-palette__tag">{{ entry.tag }}</span>
          <span v-if="entry.unread" class="mb-palette__unread" aria-label="Unread" />
          <v-icon v-if="entry.checked" icon="$check" size="16" class="mb-palette__tick" />
        </li>
        <template v-if="loading">
          <li v-for="index in 5" :key="`skeleton-${index}`" class="mb-palette__row mb-palette__skeleton" aria-hidden="true">
            <span class="mb-palette__skeleton-icon" />
            <span class="mb-palette__text">
              <span class="mb-palette__skeleton-bar" :style="{ width: `${[46, 62, 38, 55, 42][index - 1]}%`, height: '12px' }" />
              <span class="mb-palette__skeleton-bar" :style="{ width: `${[28, 34, 24, 30, 22][index - 1]}%`, height: '8px' }" />
            </span>
          </li>
        </template>
        <li v-else-if="searchProblem" class="mb-palette__empty mb-palette__problem" role="alert">{{ searchProblem }}</li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.mb-palette-scrim {
  position: fixed;
  inset: 0;
  z-index: 2600;
  background: rgba(var(--v-theme-scrim), 0.5);
}

.mb-palette {
  position: absolute;
  top: 20%;
  left: 50%;
  display: flex;
  flex-direction: column;
  width: min(560px, calc(100vw - 32px));
  height: min(453px, calc(80vh - 16px));
  overflow: hidden;
  border-radius: 16px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  transform: translateX(-50%);
}

.mb-palette__field {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}

.mb-palette__input {
  flex: 1;
}

.mb-palette__list {
  flex: 1;
  margin: 0;
  padding: 8px;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: thin;
}

.mb-palette__row {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 44px;
  margin-bottom: 6px;
  padding: 0 8px;
  border-radius: 8px;
  cursor: pointer;
}

.mb-palette__row--active {
  background: rgb(var(--v-theme-surface-container-highest));
}

.mb-palette__lead {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
}

.mb-palette__icon,
.mb-palette__clock,
.mb-palette__person {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface-variant));
}

/* A routine: its clock in a circle, on the secondary container (the link role is for links, docs/ui-style.md section 1). */
.mb-palette__clock {
  border-radius: 50%;
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}

/* Initials at the type scale's smallest size, 11px/600 (section 2), in a 20px circle. */
.mb-palette__person {
  border-radius: 50%;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.mb-palette__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.mb-palette__title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  line-height: 18px;
}

.mb-palette__title-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-palette__title b {
  font-weight: 600;
}

.mb-palette__secondary {
  overflow: hidden;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-palette__tag {
  flex: none;
  padding: 0 6px;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-container-high));
  font-size: 11px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-palette__skeleton {
  cursor: default;
}

.mb-palette__skeleton-icon {
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-palette__skeleton .mb-palette__text {
  gap: 6px;
}

.mb-palette__skeleton-bar {
  display: block;
  border-radius: 4px;
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-palette__unread {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgb(var(--v-theme-link));
}

.mb-palette__tick {
  flex: none;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* Nothing found: said above the ways on. */
.mb-palette__nothing {
  flex: none;
  margin: 0;
  padding: 12px 16px 4px;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-palette__empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* The search that didn't answer: under what matched, as tall as its line. */
.mb-palette__problem {
  height: auto;
  min-height: 45px;
  text-align: center;
}
</style>
