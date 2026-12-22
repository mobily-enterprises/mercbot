<script setup>
import { ref } from "vue";
import MercbotMenuArt from "./MercbotMenuArt.vue";
import MercbotPocket from "./MercbotPocket.vue";

// What amazing mode's one menu holds (D-322; plan item 6), inside the popover tapping Mercbot or its ☰ opens
// (MercbotAmazingHeader.vue): the place's few big tiles, each drawn (MercbotMenuArt.vue) and each the action of a drawn
// thing or one of the menu's own (amazingMenu.js), then Everything else…, which shows the rest in place; above and below
// them, Mercbot's pocket (MercbotPocket.vue, plan item 16: one menu, opened by tapping him). Each tile picked
// says its action's id as `act`, for the shell's one dispatcher. The popover's menu attributes (role, name, keys) go on
// its root.
const props = defineProps({
  // { tiles, more }, as amazingMenu.js placeMenu gives them.
  menu: { type: Object, required: true },
  // The pocket's homes, switches and rooms waiting (useAmazingShell.js `pocket`), or null for none.
  pocket: { type: Object, default: null }
});
const emit = defineEmits(["act"]);
// Everything else… pressed: the rest shown under the tiles, until the menu opens again.
const expanded = ref(false);
const shown = () => (expanded.value ? [...props.menu.tiles, ...props.menu.more] : props.menu.tiles);
</script>

<template>
  <div class="mb-amazing-menu">
    <MercbotPocket v-if="pocket" part="top" :pocket="pocket" @act="emit('act', $event)" />
    <p v-if="pocket" class="mb-amazing-menu__heading">Here</p>
    <div class="mb-amazing-menu__tiles">
      <button
        v-for="tile in shown()"
        :key="tile.id"
        type="button"
        role="menuitem"
        class="mb-amazing-menu__tile"
        :data-thing="tile.thing || undefined"
        @click="emit('act', tile.id)"
      >
        <MercbotMenuArt :kind="tile.id" />
        <span class="mb-amazing-menu__name">{{ tile.title }}</span>
      </button>
    </div>
    <button
      v-if="menu.more.length && !expanded"
      type="button"
      role="menuitem"
      class="mb-amazing-menu__more"
      aria-expanded="false"
      @click="expanded = true"
    >
      Everything else…
    </button>
    <MercbotPocket v-if="pocket" part="foot" :pocket="pocket" @act="emit('act', $event)" />
  </div>
</template>

<style scoped>
/* The tiles on the popover's own surface, as a menu's list has it (a list would bring it; a grid of tiles doesn't). */
.mb-amazing-menu {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: min(640px, calc(100dvh - 96px));
  padding: 12px;
  overflow-y: auto;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface-container));
}

.mb-amazing-menu__tiles {
  display: grid;
  grid-template-columns: repeat(2, 132px);
  gap: 8px;
}

.mb-amazing-menu__tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  min-height: 88px;
  padding: 12px 8px;
  border: 0;
  border-radius: 20px;
  background: none;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  cursor: pointer;
}

.mb-amazing-menu__tile:hover,
.mb-amazing-menu__more:hover {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-amazing-menu__tile:focus-visible,
.mb-amazing-menu__more:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-amazing-menu__name {
  font-size: 14px;
  font-weight: 600;
  line-height: 18px;
  text-align: center;
}

.mb-amazing-menu__heading {
  margin: 4px 8px 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  font-weight: 600;
}

/* Everything else…: a quiet text button under the tiles, at least 44px tall. */
.mb-amazing-menu__more {
  min-height: 44px;
  padding: 0 16px;
  border: 0;
  border-radius: 22px;
  background: none;
  color: rgb(var(--v-theme-primary));
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
</style>
