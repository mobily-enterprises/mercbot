<script setup>
import { computed, inject, ref, watch } from "vue";
import { useShellWindowSizeClass } from "@jskit-ai/shell-web/client/composables/useShellWindowSizeClass";
import { showValue } from "@local/apps/shared";
import AppBoardCard from "./AppBoardCard.vue";
import { APP_SCREEN_KEY } from "./screenKeys.js";
import { TIMELINE_DAYS, addDay, daysApart, mondayOf } from "./partDays.js";
import { useBoardCards, useToday } from "./useBoardCards.js";

// A timeline (D-140): four weeks of days, each record a row with its title on the left and a bar from its start to its
// end (in the home's time zone), in lanes by `groupBy` when it's set. A bar dragged to another day, or moved with its
// menu, starts there: its start and end move by as many days. In a compact window (under 600px) it is one week, its days
// filling the width, as four weeks of 32px days ran off a phone's screen (UI pass); wider, if its four weeks don't fit,
// it scrolls sideways. Its days narrow its query when nothing else on the screen reads it (runtime.showDays).
const WEEK = 7;
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});
/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const { queryName, cards, loading, shownNote, fieldOf, titleOf, subtitleOf, dayOf, movable, open, move, dragged, dropped } = useBoardCards(props, runtime);

const { isCompact } = useShellWindowSizeClass();
const DAYS = computed(() => (isCompact.value ? WEEK : TIMELINE_DAYS));
// Today moves on at midnight; a timeline still on today's week moves on when a new week starts, one stepped elsewhere stays.
const { today } = useToday((before, now) => {
  if (cursor.value === mondayOf(before)) cursor.value = mondayOf(now);
});
const cursor = ref(mondayOf(today.value));
const days = computed(() => Array.from({ length: DAYS.value }, (_, index) => addDay(cursor.value, index)));
const last = computed(() => days.value.at(-1));
const placedBy = () => ({ start: props.node.start, ...(props.node.end ? { end: props.node.end } : {}) });
watch(days, (shown) => runtime.showDays(queryName.value, placedBy(), shown[0], shown.at(-1)), { immediate: true });
const lane = computed(() => fieldOf("groupBy"));
const dayLabel = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC", day: "numeric", month: "short" });
// A bar's lane: its record's value of `groupBy` as the field shows it, "" (the "(none)" lane) for a record with none,
// never the "—" a field shows for nothing.
const laneOf = (value) => (value === null || value === undefined || value === "" ? "" : showValue(lane.value, value));

// Each record shown in the days on show: its lane, and the columns its bar spans (clipped to the weeks shown).
const bars = computed(() => cards.value
  .map((record) => {
    const start = dayOf(record, "start");
    const end = dayOf(record, "end") || start;
    return { record, start, end };
  })
  .filter(({ start, end }) => start && end >= days.value[0] && start <= last.value)
  .map((bar) => ({
    ...bar,
    lane: lane.value ? laneOf(bar.record[lane.value.key]) : "",
    from: Math.max(0, daysApart(days.value[0], bar.start)),
    span: daysApart(bar.start < days.value[0] ? days.value[0] : bar.start, bar.end > last.value ? last.value : bar.end) + 1
  })));
// A column of titles, then the days (a narrower title column in a compact window's week).
const columns = computed(() => `${isCompact.value ? "minmax(88px, 120px)" : "minmax(120px, 200px)"} repeat(${DAYS.value}, minmax(32px, 1fr))`);
const nothing = computed(() => (isCompact.value ? "Nothing this week." : "Nothing in these four weeks."));
const lanes = computed(() => [...Map.groupBy(bars.value, (bar) => bar.lane)].sort(([a], [b]) => a.localeCompare(b)));

const moveTo = (bar, day) => move(bar.record, daysApart(bar.start, day));
function drop(day) {
  const record = dropped();
  const bar = record && bars.value.find((entry) => entry.record === record);
  if (bar && bar.start !== day) moveTo(bar, day);
}
</script>

<template>
  <v-card flat class="app-timeline">
    <div class="d-flex align-center ga-2 mb-2">
      <div class="mb-text-18 flex-grow-1">{{ dayLabel(days[0]) }} – {{ dayLabel(last) }}</div>
      <v-btn variant="text" size="small" @click="cursor = mondayOf(today)">Today</v-btn>
      <v-btn icon="$chevronLeft" size="small" variant="text" aria-label="Earlier" @click="cursor = addDay(cursor, -7)" />
      <v-btn icon="$chevronRight" size="small" variant="text" aria-label="Later" @click="cursor = addDay(cursor, 7)" />
    </div>
    <v-skeleton-loader v-if="loading" type="table-tbody" />
    <div v-else class="app-timeline__scroll">
      <div class="app-timeline__grid" :class="{ 'app-timeline__grid--week': isCompact }" :style="{ gridTemplateColumns: columns }">
        <div
          v-for="(day, index) in days"
          :key="day"
          class="mb-text-11 pb-1"
          :class="[day === today ? 'text-primary' : 'text-on-surface-variant', index % 7 === 0 || day === today ? 'app-timeline__day--named' : 'text-center']"
          :style="{ gridColumn: index + 2 }"
        >
          {{ index % 7 === 0 || day === today ? dayLabel(day) : Number(day.slice(8)) }}
        </div>
        <template v-for="[name, laneBars] in lanes" :key="name">
          <div v-if="lane" class="mb-text-12 text-on-surface-variant pt-2" :style="{ gridColumn: `1 / span ${DAYS + 1}` }">{{ name || "(none)" }}</div>
          <template v-for="bar in laneBars" :key="bar.record.id">
            <div
              class="app-timeline__label pr-2"
              :class="{ 'app-clickable': node.onClick }"
              :style="{ gridColumn: 1 }"
              @click="open(bar.record)"
            >
              <div class="mb-text-13 app-timeline__title">{{ titleOf(bar.record) }}</div>
              <div v-if="subtitleOf(bar.record)" class="mb-text-12 text-on-surface-variant app-timeline__title">{{ subtitleOf(bar.record) }}</div>
            </div>
            <div
              class="app-timeline__track bg-surface-container-low rounded"
              :style="{ gridColumn: `2 / span ${DAYS}`, gridTemplateColumns: `repeat(${DAYS}, minmax(32px, 1fr))` }"
            >
              <div
                v-for="(day, index) in days"
                :key="day"
                class="app-timeline__cell"
                :style="{ gridColumn: index + 1 }"
                :aria-label="dayLabel(day)"
                data-testid="app-timeline-day"
                @dragover.prevent
                @drop.prevent="drop(day)"
              />
              <div class="app-timeline__bar" :style="{ gridColumn: `${bar.from + 1} / span ${bar.span}` }">
                <AppBoardCard
                  bar
                  :title="titleOf(bar.record)"
                  :clickable="Boolean(node.onClick)"
                  :movable="movable"
                  :day="bar.start"
                  @open="open(bar.record)"
                  @move="(to) => moveTo(bar, to)"
                  @drag="dragged = bar.record"
                />
              </div>
            </div>
          </template>
        </template>
      </div>
      <div v-if="!bars.length" class="mb-text-12 text-on-surface-variant py-4">{{ nothing }}</div>
    </div>
    <p v-if="shownNote" class="mb-text-12 text-on-surface-variant mt-2 mb-0">{{ shownNote }}</p>
  </v-card>
</template>

<style scoped>
.app-timeline__scroll {
  overflow-x: auto;
}
.app-timeline__grid {
  display: grid;
  row-gap: 4px;
  min-width: 1016px;
}
/* A compact window's week fits its width: no sideways scroll. */
.app-timeline__grid--week {
  min-width: 0;
}
/* A week's first day and today name their month ("Nov 30"): one line, never wrapped in their 32px column
   (docs/ui-style.md, section 2), starting at the column's edge so the next day's number stays clear of it. */
.app-timeline__day--named {
  text-align: start;
  white-space: nowrap;
}
.app-timeline__label {
  min-width: 0;
  align-self: center;
}
.app-timeline__title {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.app-clickable {
  cursor: pointer;
}
.app-timeline__track {
  display: grid;
  min-height: 40px;
}
.app-timeline__cell {
  grid-row: 1;
}
.app-timeline__bar {
  grid-row: 1;
  min-width: 0;
  z-index: 1;
}
</style>
