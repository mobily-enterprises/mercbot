<script setup>
import { ref } from "vue";
import MercbotMenu from "@/components/mercbot/MercbotMenu.vue";
import AppStatusChip from "./AppStatusChip.vue";

// One card of a board, calendar or timeline (D-140): its title and subtitle, a board card's status chip (`chip`, D-334:
// its words and look, appColours.js rowChip), its click, dragging, and a menu that moves
// it without dragging: to one of `choices` (a board's columns), a menu (docs/ui-style.md, "Menus"), or to a day (`day`: a
// calendar's or timeline's), a small dialog its button says it opens. A `bar` (a timeline's) shows no words, which its
// lane's label shows: only its colour and its Move.
const props = defineProps({
  title: { type: String, required: true },
  subtitle: { type: String, default: "" },
  chip: { type: Object, default: null },
  clickable: { type: Boolean, default: false },
  movable: { type: Boolean, default: false },
  choices: { type: Array, default: null },
  day: { type: String, default: "" },
  dense: { type: Boolean, default: false },
  bar: { type: Boolean, default: false }
});
const emit = defineEmits(["open", "move", "drag"]);
// A card that opens is a button: Enter and Space on it open it (Space without scrolling the page); the keys pressed on
// its Move button are the button's.
function press(event) {
  if (!props.clickable || event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  emit("open");
}
const moving = ref(false);
const chosenDay = ref("");
function openMenu(open) {
  moving.value = open;
  if (open) chosenDay.value = props.day;
}
function moveTo(to) {
  moving.value = false;
  emit("move", to);
}
</script>

<template>
  <v-card
    variant="flat"
    :color="bar ? 'primary-container' : 'surface'"
    rounded="lg"
    class="app-card d-flex align-start"
    :class="{ 'app-card--dense': dense || bar, 'app-card--bar': bar, 'app-clickable': clickable }"
    :aria-label="bar ? title : undefined"
    :draggable="movable"
    :tabindex="clickable ? 0 : undefined"
    :role="clickable ? 'button' : undefined"
    data-testid="app-card"
    @click="clickable && emit('open')"
    @keydown="press"
    @dragstart="emit('drag')"
  >
    <div class="flex-grow-1 app-card__words">
      <template v-if="!bar">
        <div class="mb-text-13 app-card__title" :title="dense ? title : undefined">{{ title }}</div>
        <div v-if="subtitle && !dense" class="mb-text-12 text-on-surface-variant">{{ subtitle }}</div>
        <AppStatusChip v-if="chip && !dense" :chip="chip" size="small" class="app-card__chip" />
      </template>
    </div>
    <MercbotMenu v-if="movable && choices" :model-value="moving" :close-on-content-click="false" @update:model-value="openMenu">
      <template #activator="{ props: opener }">
        <v-btn v-bind="opener" icon="$moreVert" variant="text" size="x-small" :aria-label="`Move ${title}`" @click.stop />
      </template>
      <!-- "Move to" is for the eye: the menu's name, its button's, says it. -->
      <template #default="{ menu }">
        <v-list v-bind="menu" density="compact">
          <v-list-subheader aria-hidden="true">Move to</v-list-subheader>
          <v-list-item v-for="choice in choices" :key="choice.value" role="menuitem" :title="choice.label" @click="moveTo(choice.value)" />
        </v-list>
      </template>
    </MercbotMenu>
    <v-menu
      v-else-if="movable"
      content-class="mb-popover"
      :model-value="moving"
      :close-on-content-click="false"
      :activator-props="{ 'aria-haspopup': 'dialog' }"
      @update:model-value="openMenu"
    >
      <template #activator="{ props: opener }">
        <v-btn v-bind="opener" icon="$moreVert" variant="text" size="x-small" :aria-label="`Move ${title}`" @click.stop />
      </template>
      <v-card class="pa-3" min-width="240" role="dialog" :aria-label="`Move ${title}`">
        <v-text-field v-model="chosenDay" type="date" label="Move to" variant="outlined" density="compact" hide-details class="mb-2" />
        <v-btn color="primary" variant="flat" block :disabled="!chosenDay || chosenDay === day" @click="moveTo(chosenDay)">Move</v-btn>
      </v-card>
    </v-menu>
  </v-card>
</template>

<style scoped>
.app-card {
  padding: 8px 4px 8px 12px;
}
.app-card--dense {
  padding: 2px 2px 2px 8px;
}
.app-card[draggable="true"] {
  cursor: grab;
}
.app-card__words {
  min-width: 0;
}
.app-card__title {
  overflow-wrap: anywhere;
}
.app-card__chip {
  margin-top: 4px;
}
.app-card--dense .app-card__title {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.app-card--bar {
  min-height: 28px;
  justify-content: flex-end;
}
.app-clickable {
  cursor: pointer;
}
.app-card:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
</style>
