<script setup>
import { computed, onMounted, ref } from "vue";
import MercbotMenuArt from "./MercbotMenuArt.vue";
import { useAppInstall } from "./appInstall.js";
import extensions from "./extensions.js";
import { homeInitial, homeTileStyle } from "./homesApi.js";

// Mercbot's pocket (amazing mode, D-322; plan item 16, design P10), in his one menu (decided: one menu, opened by tapping
// him): what's about the person and everywhere, not the place they're in. At its top (`part` "top"): their homes as
// little houses, the one they're in lit, each another a tap away, and each invitation an envelope opening the Invitation
// card; the quick switches (dark mode, notifications, Classic); and what waits for them, each room a row going there
// (the shell's one waiting model). At its foot ("foot"): People, You, Help, Find anything (the Find card, plan item 39),
// Install on phone (where the browser can), Home files, what a copy built on Mercbot adds (extensions.js `amazingPocket`) and the copy's own ways out
// (`accountMenu`'s foot: Sign out). Each says what it picked as `act`, for the shell's one dispatcher; a copy's own
// item runs itself, as the account menu runs it.
const props = defineProps({
  part: { type: String, required: true },
  // { homeName, homes, current, invitations, dark, waiting }, as the shell's pocket gives it (useAmazingShell.js).
  pocket: { type: Object, required: true }
});
const emit = defineEmits(["act"]);
const { canInstall, install } = useAppInstall();

// The houses: each home (the one the person is in named so), then each invitation's envelope.
const houses = computed(() => [
  ...props.pocket.homes.map((home) => ({
    key: `home-${home.id}`, home, current: home.slug === props.pocket.current,
    label: home.slug === props.pocket.current ? `${home.name}, the home you're in` : `Go to ${home.name}`,
    picked: { action: "home", slug: home.slug }
  })),
  ...props.pocket.invitations.map((invitation) => ({
    key: `invitation-${invitation.id}`, home: invitation, envelope: true, label: `Invitation from ${invitation.name}`, picked: "invitations"
  }))
]);
// The quick switches: dark mode and Classic as switches; Notifications opens its card, which knows this device's.
const switches = computed(() => [
  { title: "Dark mode", checked: Boolean(props.pocket.dark), picked: "dark" },
  { title: "Notifications", checked: null, picked: "notifications" },
  { title: "Classic", checked: false, picked: "classic" }
]);
const waitingPicks = computed(() => props.pocket.waiting.map((room) => ({ action: "waiting", chatId: room.chatId })));

// A copy's own items not for everyone are asked whether the person sees them, once, as the account menu asks: by the
// foot, which draws them, never by the top as well (each `visible` may be a read of its own).
const shownExtras = ref(new Set());
async function askVisible() {
  const answers = await Promise.all((extensions.amazingPocket || []).map((entry) => (entry.visible ? entry.visible().catch(() => false) : true)));
  shownExtras.value = new Set((extensions.amazingPocket || []).filter((_entry, index) => answers[index]));
}
onMounted(() => {
  if (props.part === "foot") askVisible();
});
const tiles = computed(() => [
  { title: "People", art: "people", picked: "people" },
  { title: "You", art: "you", picked: "you" },
  { title: "Help", art: "help", picked: "help" },
  { title: "Find anything", art: "search", picked: "search" },
  ...(canInstall.value ? [{ title: "Install on phone", art: "install", run: () => install().catch(() => {}) }] : []),
  { title: "Home files", art: "homefiles", picked: "homefiles" },
  ...[...shownExtras.value].map((entry) => ({ title: entry.title, art: "extra", drawing: entry.art, picked: { action: "extra", entry } })),
  ...(extensions.accountMenu || []).filter((item) => item.place === "foot" && !item.visible)
    .map((item) => ({ title: item.title, art: item.title === "Sign out" ? "signout" : "extra", run: () => item.run() }))
]);
function choose(tile) {
  if (!tile.run) {
    emit("act", tile.picked);
    return;
  }
  tile.run();
  emit("act", "close");
}
</script>

<template>
  <div v-if="part === 'top'" class="mb-pocket">
    <div class="mb-pocket__houses" role="group" aria-label="Your homes">
      <button
        v-for="house in houses"
        :key="house.key"
        type="button"
        role="menuitem"
        class="mb-pocket__house"
        :class="{ 'mb-pocket__house--current': house.current, 'mb-pocket__house--envelope': house.envelope }"
        :aria-current="house.current ? 'true' : undefined"
        :aria-label="house.label"
        @click="emit('act', house.picked)"
      >
        <span class="mb-pocket__roof" aria-hidden="true" />
        <span class="mb-pocket__door" :style="homeTileStyle(house.home)" aria-hidden="true">{{ homeInitial(house.home) }}</span>
        <span class="mb-pocket__home-name" aria-hidden="true">{{ house.home.name }}</span>
      </button>
    </div>
    <div class="mb-pocket__switches" role="group" aria-label="Quick switches">
      <button
        v-for="entry in switches"
        :key="entry.picked"
        type="button"
        :role="entry.checked === null ? 'menuitem' : 'menuitemcheckbox'"
        :aria-checked="entry.checked === null ? undefined : String(entry.checked)"
        class="mb-pocket__switch"
        :class="{ 'mb-pocket__switch--on': entry.checked }"
        @click="emit('act', entry.picked)"
      >
        <MercbotMenuArt :kind="entry.picked" />
        <span class="mb-pocket__switch-name">{{ entry.title }}</span>
      </button>
    </div>
    <template v-if="pocket.waiting.length">
      <p class="mb-pocket__heading">Waiting for you</p>
      <button
        v-for="(room, index) in pocket.waiting"
        :key="room.chatId"
        type="button"
        role="menuitem"
        class="mb-pocket__waiting"
        @click="emit('act', waitingPicks[index])"
      >
        <span class="mb-pocket__waiting-room">{{ room.title }}</span>
        <span class="mb-pocket__waiting-line">{{ room.line }}</span>
      </button>
    </template>
  </div>
  <div v-else class="mb-pocket mb-pocket--foot" role="group" aria-label="You and your homes">
    <button v-for="tile in tiles" :key="tile.title" type="button" role="menuitem" class="mb-pocket__tile" @click="choose(tile)">
      <component :is="tile.drawing" v-if="tile.drawing" />
      <MercbotMenuArt v-else :kind="tile.art" />
      <span class="mb-pocket__name">{{ tile.title }}</span>
    </button>
  </div>
</template>

<style scoped>
.mb-pocket {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mb-pocket__houses,
.mb-pocket__switches {
  display: flex;
  gap: 8px;
  overflow-x: auto;
}

/* A house: a roof over a door wearing the home's initial in its own colour, its name under it. */
.mb-pocket__house {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: center;
  width: 72px;
  min-height: 88px;
  padding: 6px 4px;
  border: 0;
  border-radius: 16px;
  background: none;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  cursor: pointer;
}

.mb-pocket__roof {
  width: 0;
  height: 0;
  border-right: 26px solid transparent;
  border-bottom: 16px solid rgb(var(--v-theme-outline));
  border-left: 26px solid transparent;
}

.mb-pocket__house--current {
  background: rgb(var(--v-theme-secondary-container));
}

.mb-pocket__house--current .mb-pocket__roof {
  border-bottom-color: rgb(var(--v-theme-primary));
}

.mb-pocket__house--envelope .mb-pocket__roof {
  border-bottom-color: rgb(var(--v-theme-tertiary));
}

.mb-pocket__door {
  display: grid;
  place-items: center;
  width: 40px;
  height: 32px;
  border-radius: 0 0 6px 6px;
  font-weight: 600;
}

.mb-pocket__home-name {
  width: 100%;
  margin-top: 4px;
  overflow: hidden;
  font-size: 12px;
  line-height: 16px;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-pocket__switch,
.mb-pocket__tile {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-height: 88px;
  padding: 8px 4px;
  border: 0;
  border-radius: 20px;
  background: none;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.mb-pocket__switch--on {
  background: rgb(var(--v-theme-secondary-container));
}

.mb-pocket__heading {
  margin: 4px 8px 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  font-weight: 600;
}

.mb-pocket__waiting {
  display: flex;
  flex-direction: column;
  min-height: 48px;
  padding: 6px 12px;
  border: 0;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.mb-pocket__waiting-room {
  font-weight: 600;
}

.mb-pocket__waiting-line {
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-pocket--foot {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
}

.mb-pocket__house:hover,
.mb-pocket__switch:hover,
.mb-pocket__tile:hover,
.mb-pocket__waiting:hover {
  background: rgb(var(--v-theme-surface-container-highest));
}

.mb-pocket button:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
</style>
