<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotContextMenu from "./MercbotContextMenu.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotSceneThumb from "./MercbotSceneThumb.vue";
import { chatsApi } from "./chatsApi.js";
import { toChatRow } from "./chatDirectory.js";
import { roomPickerSections, roomTileMenu } from "./roomPickerSections.js";
import { useTouchGestures } from "./useTouchGestures.js";

// Go to a room (amazing mode, D-322; the owner, 21 Dec 2026: the menu must be "SUPER user friendly", "At the most, 'go
// to a room'"): every place the person can go, as places to pick, in the shared dialog frame, which comes up as a card
// in the chat. Grouped as roomPickerSections.js says: their rooms, rooms they can drop into, their bots' dens, quiet
// corners with people, rooms put away (Show again), the attic (archived rooms) and bots on holiday (archived bots),
// each brought back by whoever may, the last two after a confirmation, as Classic's sidebar brings them back. A room is
// the small picture of its place (MercbotSceneThumb.vue), a bot its face. Past 12 places a search field finds them by
// name, the attic's beyond the pages read asked of the server. Picking one says which (`pick`) and closes it; Show
// again and restoring keep it open, the place moving to its section.
const open = defineModel({ type: Boolean, default: false });
const props = defineProps({
  // What the sections are made from: { chats, publicRooms, bots, people, me, openId, manages } (roomPickerSections.js).
  places: { type: Object, default: () => ({}) },
  // Whether the attic has more archived rooms than read so far (useArchivedChats' next page).
  atticMore: { type: Boolean, default: false },
  // The person's groups, Classic's sidebar sections (`places.sections` when it holds them instead).
  sections: { type: Array, default: () => [] }
});
// `command` is one of the sidebar's own (useSidebarCommands.js): show, unarchiveChat, unarchiveBot, moreArchived, and a
// tile's menu's pin, unpin, markRead, markUnread, mute, unmute, moveChat, createSection and hide.
const emit = defineEmits(["pick", "command"]);

const query = ref("");
watch(open, (shown) => {
  if (!shown) query.value = "";
});
const groups = computed(() => props.places.sections || props.sections);

// The attic is read a page at a time: while more of it is unread, a search asks the server for the archived rooms named
// so (as the search palette does), a moment after typing stops, so one past the pages read is found too.
const atticFound = ref([]);
const atticProblem = ref("");
let atticTimer = null;
watch([query, () => props.atticMore, open], ([typed, more, shown]) => {
  clearTimeout(atticTimer);
  atticFound.value = [];
  atticProblem.value = "";
  const text = typed.trim();
  if (!text || !more || !shown) return;
  atticTimer = setTimeout(async () => {
    try {
      const page = await chatsApi.archived({ q: text });
      if (query.value.trim() === text) atticFound.value = page.chats.map(toChatRow);
    } catch {
      if (query.value.trim() === text) atticProblem.value = "The attic couldn't be searched just now. Try again.";
    }
  }, 150);
});
onBeforeUnmount(() => clearTimeout(atticTimer));
const built = computed(() => roomPickerSections({ ...props.places, sections: groups.value, query: query.value, archivedFound: atticFound.value }));

function pick(place) {
  // The tap that ends a long-press opened the tile's menu; it goes nowhere.
  if (tapAfterHold() || !place.go) return;
  open.value = false;
  emit("pick", place.go);
}

// Restoring an archived room or bot: asked first, in a card that isn't a danger (it can be put back again).
const asking = ref(null);
const askingOpen = computed({
  get: () => Boolean(asking.value),
  set: (value) => {
    if (!value) asking.value = null;
  }
});
const question = computed(() => {
  const place = asking.value;
  if (!place) return { title: "", text: "", confirmLabel: "" };
  return place.restore === "unarchiveBot"
    ? { title: `Resume ${place.title}?`, text: `${place.title} comes back to work for everyone in the home. Its routines and watches stay paused.`, confirmLabel: "Resume" }
    : { title: `Bring ${place.title} back?`, text: "The room comes out of the attic for everyone in it, and can be written in again.", confirmLabel: "Bring back" };
});
function restore(place) {
  if (place.restore === "show") emit("command", { name: "show", args: { chatId: place.chat.id } });
  else asking.value = place;
}
function confirmRestore() {
  const place = asking.value;
  if (!place) return;
  emit("command", place.restore === "unarchiveBot"
    ? { name: "unarchiveBot", args: { botId: place.bot.id } }
    : { name: "unarchiveChat", args: { chatId: place.chat.id } });
}
const restoreLabel = (place) => (place.restore === "show" ? "Show again" : place.restore === "unarchiveBot" ? "Resume" : "Bring back");

// Arranging (design 3.4): a tile of the person's own place opens its menu (roomTileMenu: favourites, groups, put away,
// read and mute) when held on a touch screen (useTouchGestures.js: held still, never a scroll or a touch from the
// screen's edge), right-clicked, or from its More, which the keyboard reaches and shows as the tile has focus. Each
// item is a sidebar command, emitted as `command`; the card stays open and the place moves to its new section.
const menuOf = (place) => roomTileMenu(place, { sections: groups.value, me: props.places.me, manages: props.places.manages });
const tileMenu = ref({ open: false, target: [0, 0], items: [] });
function openTileMenu(place, target) {
  const items = menuOf(place);
  if (!items.length) return;
  tileMenu.value = {
    open: true,
    target,
    items: items.map((item) => (item.divider ? item : { title: item.title, icon: item.icon, run: () => emit("command", item.command) }))
  };
}
function rightClick(event, place) {
  if (!menuOf(place).length) return;
  event.preventDefault();
  openTileMenu(place, [event.clientX, event.clientY]);
}
function openFromMore(event, place) {
  const box = event.currentTarget.getBoundingClientRect();
  openTileMenu(place, [box.left, box.bottom]);
}
const { start: pressStart, move: pressMove, end: pressEnd, tapAfterHold } = useTouchGestures({
  takes: (place) => menuOf(place).length > 0,
  hold: openTileMenu,
  // A tile pulled sideways is nothing: the card's tiles have no swipe.
  swipe: () => {}
});
</script>

<template>
  <MercbotDialogFrame :open="open" title="Go to a room" intro="Where to? Pick a place and I'll take you there." :width="640" @close="open = false">
    <v-text-field
      v-if="built.searchable"
      v-model="query"
      type="search"
      class="mb-room-picker__search"
      placeholder="Find a place by name"
      aria-label="Find a place by name"
      prepend-inner-icon="$search"
      variant="outlined"
      density="compact"
      hide-details
    />
    <p v-if="!built.count" class="mb-room-picker__none">No other rooms yet. Ask me to start one!</p>
    <p v-else-if="!built.sections.length" class="mb-room-picker__none">No place called “{{ query.trim() }}”.</p>
    <p v-if="atticProblem" class="mb-room-picker__none" role="status">{{ atticProblem }}</p>
    <section v-for="section in built.sections" :key="section.key" class="mb-room-picker__section" :aria-label="section.title">
      <h3 class="mb-room-picker__title">{{ section.title }}</h3>
      <div class="mb-room-picker">
        <div v-for="place in section.places" :key="place.id" class="mb-room-picker__place">
          <button
            type="button"
            class="mb-room-picker__room"
            :disabled="!place.go"
            :aria-label="place.go ? `Go to ${place.title}` : place.title"
            @click="pick(place)"
            @contextmenu="rightClick($event, place)"
            @pointerdown="pressStart($event, place)"
            @pointermove="pressMove"
            @pointerup="pressEnd"
            @pointercancel="pressEnd"
          >
            <MercbotSceneThumb v-if="place.kind !== 'bot'" :title="place.title" />
            <span v-else class="mb-room-picker__face"><MercbotAvatar :bot="place.bot" :size="56" still /></span>
            <span class="mb-room-picker__name">{{ place.title }}</span>
          </button>
          <button
            v-if="menuOf(place).length"
            type="button"
            class="mb-room-picker__more-for"
            :aria-label="`More for ${place.title}`"
            aria-haspopup="menu"
            @click="openFromMore($event, place)"
          >
            <span class="mb-room-picker__more-dot"><v-icon icon="$moreVert" size="20" aria-hidden="true" /></span>
          </button>
          <MercbotPill v-if="place.restore" class="mb-room-picker__restore" @click="restore(place)">{{ restoreLabel(place) }}</MercbotPill>
        </div>
      </div>
      <MercbotPill v-if="section.key === 'attic' && atticMore && !query" class="mb-room-picker__more" @click="emit('command', { name: 'moreArchived' })">Show more</MercbotPill>
    </section>
    <MercbotContextMenu v-model="tileMenu.open" :target="tileMenu.target" :items="tileMenu.items" />
    <MercbotConfirmDialog
      v-model="askingOpen"
      :title="question.title"
      :text="question.text"
      :confirm-label="question.confirmLabel"
      :danger="false"
      @confirm="confirmRestore"
    />
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-room-picker__search {
  margin: 0 0 12px;
}

.mb-room-picker__section + .mb-room-picker__section {
  margin-top: 16px;
}

.mb-room-picker__title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-room-picker {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 12px;
}

.mb-room-picker__place {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.mb-room-picker__room {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  min-height: 88px;
  padding: 6px;
  border: 0;
  border-radius: 18px;
  background: none;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  text-align: left;
  cursor: pointer;
  /* Held for its menu, a tile isn't selected or given the phone's own callout. */
  -webkit-touch-callout: none;
  user-select: none;
}

/* A tile's More: a 44px target over its picture's corner, shown while the tile is hovered or has focus, and always on a
   touch screen, where nothing hovers. */
.mb-room-picker__more-for {
  position: absolute;
  top: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: none;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
  opacity: 0;
}

.mb-room-picker__more-dot {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-highest));
}

.mb-room-picker__place:hover .mb-room-picker__more-for,
.mb-room-picker__place:focus-within .mb-room-picker__more-for {
  opacity: 1;
}

.mb-room-picker__more-for:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}

@media (hover: none) {
  .mb-room-picker__more-for {
    opacity: 1;
  }
}

.mb-room-picker__room:disabled {
  cursor: default;
}

.mb-room-picker__room:not(:disabled):hover {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-room-picker__room:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-room-picker__face {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 120 / 72;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface-container));
}

.mb-room-picker__name {
  overflow: hidden;
  padding: 0 4px;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-room-picker__restore {
  align-self: flex-start;
  margin-left: 6px;
}

.mb-room-picker__more {
  margin-top: 8px;
}

.mb-room-picker__none {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
