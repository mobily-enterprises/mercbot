<script setup>
import { computed, inject } from "vue";
import { useTheme } from "vuetify";
import { choiceLook } from "@local/apps/shared";
import AppBoardCard from "./AppBoardCard.vue";
import { rowChip, valueChipLook } from "./appColours.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";
import { useBoardCards } from "./useBoardCards.js";

// A board (D-140): a column for each choice of a choice field, and the records as cards in theirs. A card dragged to
// another column, or moved with its menu, takes that choice. Records with none come first, under "(none)". The columns
// scroll sideways on a narrow screen. A board showing only its query's first records says so under it, and a column's
// count then reads "· 12+": at least that many, never the column's whole.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});
/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const { cards, loading, partial, shownNote, fieldOf, titleOf, subtitleOf, wordsOf, movable, open, move, dragged, dropped } = useBoardCards(props, runtime);
// A card's status chip (D-334), as a list row's: its words, and its look by the board's tone, else its value's own.
const theme = useTheme();
const cardChips = computed(() => new Map(props.node.chip ? cards.value.map((record) => [record, rowChip(props.node.chip, chipWords(record), {
  evaluate: runtime.evaluate,
  scope: runtime.rowScope(props.node.rows, record),
  record,
  dark: theme.current.value.dark
})]) : []));
const chipWords = (record) => (props.node.chip ? wordsOf(props.node.chip.value, record) : "");

const field = computed(() => fieldOf("groupBy"));
const columns = computed(() => {
  const choices = field.value?.options?.choices || [];
  const key = field.value?.key;
  const of = (choice) => cards.value.filter((record) => (record[key] ?? "") === choice);
  const none = cards.value.filter((record) => !choices.includes(record[key]));
  return [...(none.length ? [{ value: "", label: "(none)", cards: none }] : []), ...choices.map((choice) => ({ value: choice, label: choice, cards: of(choice) }))];
});
const choices = computed(() => columns.value.map(({ value, label }) => ({ value, label })));
// A column whose choice has a look of its own (D-334) heads it as that choice's chip, its tone, colour and icon, as the
// choice's chips are drawn elsewhere; a choice without one, and "(none)", head theirs in plain words.
const headLooks = computed(() => new Map(columns.value.flatMap(({ value }) => {
  const look = choiceLook(field.value, value);
  return look ? [[value, valueChipLook(undefined, look, theme.current.value.dark)]] : [];
})));

function drop(column) {
  const record = dropped();
  if (record && (record[field.value?.key] ?? "") !== column.value) move(record, column.value);
}
</script>

<template>
  <div>
    <div class="app-board d-flex ga-3 pb-2">
      <section
        v-for="column in columns"
        :key="column.value"
        class="app-board__column rounded-lg pa-2 bg-surface-container-low d-flex flex-column ga-2"
        :aria-label="column.label"
        data-testid="app-board-column"
        @dragover.prevent
        @drop.prevent="drop(column)"
      >
        <div class="mb-text-13 mb-text-strong px-1">
          <v-chip
            v-if="headLooks.has(column.value)"
            size="small"
            :variant="headLooks.get(column.value).variant"
            :style="headLooks.get(column.value).style"
            :color="headLooks.get(column.value).color"
            :prepend-icon="headLooks.get(column.value).icon"
          >
            {{ column.label }}
          </v-chip>
          <template v-else>{{ column.label }}</template> <span class="text-on-surface-variant">· {{ column.cards.length }}{{ partial ? "+" : "" }}</span>
        </div>
        <template v-if="loading">
          <v-skeleton-loader v-for="index in 2" :key="index" type="list-item-two-line" class="rounded-lg" />
        </template>
        <AppBoardCard
          v-for="record in column.cards"
          v-else
          :key="record.id"
          :title="titleOf(record)"
          :subtitle="subtitleOf(record)"
          :chip="cardChips.get(record) ?? null"
          :clickable="Boolean(node.onClick)"
          :movable="movable"
          :choices="choices.filter((choice) => choice.value !== column.value)"
          @open="open(record)"
          @move="(to) => move(record, to)"
          @drag="dragged = record"
        />
        <div v-if="!loading && !column.cards.length" class="mb-text-12 text-on-surface-variant px-1 py-2">Nothing here.</div>
      </section>
    </div>
    <p v-if="shownNote" class="mb-text-12 text-on-surface-variant mt-2 mb-0">{{ shownNote }}</p>
  </div>
</template>

<style scoped>
.app-board {
  overflow-x: auto;
}
.app-board__column {
  flex: 0 0 272px;
  min-height: 120px;
}
</style>
