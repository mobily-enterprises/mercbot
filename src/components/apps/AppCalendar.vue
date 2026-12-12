<script setup>
import { computed, inject, ref, watch } from "vue";
import { useShellWindowSizeClass } from "@jskit-ai/shell-web/client/composables/useShellWindowSizeClass";
import AppBoardCard from "./AppBoardCard.vue";
import { APP_SCREEN_KEY } from "./screenKeys.js";
import { addDay, daysApart, mondayOf, monthDays } from "./partDays.js";
import { useBoardCards, useToday } from "./useBoardCards.js";

// A calendar (D-140): a month of weeks (or one week, `span`), each record a card on the day of its date, in the home's
// time zone. A card dragged to another day, or moved with its menu, moves its date (and its end) by as many days. A
// month is its grid of weeks from a medium window up; in a compact one (under 600px), where seven columns leave a card a
// few letters, it is the month's days that hold something, and today, each with its cards (UI pass). A week is its
// week's days at every width. It shows the records its query reads: the query picks the range, and its days on show
// narrow it when nothing else on the screen reads it (runtime.showDays).
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});
/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const { queryName, cards, loading, shownNote, titleOf, subtitleOf, dayOf: homeDayOf, movable, open, move, dragged, dropped } = useBoardCards(props, runtime);
// A record that says it's all day (`all_day`, as the calendar layer writes it on the home's events) is kept at midday UTC
// on its day (calendarSync.js), which east of UTC+12 is already the next day there: it sits on its UTC date, in every time
// zone. Any other sits on the day of its date in the home's time zone.
const dayOf = (record, key) => {
  const value = record?.[props.node[key]];
  return record?.all_day === true && value ? new Date(value).toISOString().slice(0, 10) : homeDayOf(record, key);
};
const { isCompact } = useShellWindowSizeClass();

const week = computed(() => props.node.span === "week");
// A month in a compact window: its own days (not the weeks' ends from the months around it) that hold a card, and today.
const agenda = computed(() => !week.value && isCompact.value);
// The first day shown for a day: its week's Monday, or the first of its month.
const startOf = (day) => (week.value ? mondayOf(day) : `${day.slice(0, 7)}-01`);
// Today moves on at midnight; a calendar still on today's week or month moves on with it, one stepped elsewhere stays.
const { today } = useToday((before, now) => {
  if (cursor.value === startOf(before)) cursor.value = startOf(now);
});
const todayStart = () => startOf(today.value);
const cursor = ref(todayStart());
const days = computed(() => {
  if (week.value) return Array.from({ length: 7 }, (_, index) => addDay(mondayOf(cursor.value), index));
  return monthDays(cursor.value);
});
// The day after the last is read too: an all-day event of the last day sits there east of UTC+12 (dayOf), and anything
// else of that day finds no place to show.
watch(days, (shown) => runtime.showDays(queryName.value, { date: props.node.date }, shown[0], addDay(shown.at(-1), 1)), { immediate: true });
const month = computed(() => cursor.value.slice(0, 7));
const heading = computed(() => {
  const format = (day, options) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC", ...options });
  if (!week.value) return format(`${month.value}-01`, { month: "long", year: "numeric" });
  return `${format(days.value[0], { day: "numeric", month: "short" })} – ${format(days.value[6], { day: "numeric", month: "short", year: "numeric" })}`;
});
const byDay = computed(() => Map.groupBy(cards.value.filter((record) => dayOf(record, "date")), (record) => dayOf(record, "date")));
const weekdays = computed(() => days.value.slice(0, 7).map((day) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC", weekday: "short" })));
const agendaDays = computed(() => days.value.filter((day) => day.slice(0, 7) === month.value && (byDay.value.has(day) || day === today.value)));
const dayLabel = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });

function step(direction) {
  if (week.value) {
    cursor.value = addDay(mondayOf(cursor.value), 7 * direction);
    return;
  }
  const [year, monthNumber] = month.value.split("-").map(Number);
  cursor.value = new Date(Date.UTC(year, monthNumber - 1 + direction, 1)).toISOString().slice(0, 10);
}
const goToday = () => (cursor.value = todayStart());
const moveTo = (record, day) => move(record, daysApart(dayOf(record, "date"), day));
function drop(day) {
  const record = dropped();
  if (record && dayOf(record, "date") !== day) moveTo(record, day);
}
</script>

<template>
  <v-card flat class="app-calendar">
    <div class="d-flex align-center ga-2 mb-2">
      <div class="mb-text-18 flex-grow-1">{{ heading }}</div>
      <v-btn variant="text" size="small" @click="goToday">Today</v-btn>
      <v-btn icon="$chevronLeft" size="small" variant="text" :aria-label="week ? 'Previous week' : 'Previous month'" @click="step(-1)" />
      <v-btn icon="$chevronRight" size="small" variant="text" :aria-label="week ? 'Next week' : 'Next month'" @click="step(1)" />
    </div>
    <v-skeleton-loader v-if="loading" type="table-tbody" />
    <!-- A compact window's month with nothing in it, today in another month: one line says so (docs/ui-style.md, section 9). -->
    <p v-else-if="agenda && !agendaDays.length" class="mb-text-13 text-on-surface-variant my-4">Nothing this month.</p>
    <div v-else-if="week || agenda" class="d-flex flex-column ga-2">
      <section
        v-for="day in week ? days : agendaDays"
        :key="day"
        class="rounded-lg pa-2 bg-surface-container-low"
        :aria-label="dayLabel(day)"
        data-testid="app-calendar-day"
        @dragover.prevent
        @drop.prevent="drop(day)"
      >
        <div class="mb-text-12 mb-1" :class="day === today ? 'text-primary' : 'text-on-surface-variant'">{{ dayLabel(day) }}</div>
        <div class="d-flex flex-column ga-1">
          <AppBoardCard
            v-for="record in byDay.get(day) || []"
            :key="record.id"
            :title="titleOf(record)"
            :subtitle="subtitleOf(record)"
            :clickable="Boolean(node.onClick)"
            :movable="movable"
            :day="day"
            @open="open(record)"
            @move="(to) => moveTo(record, to)"
            @drag="dragged = record"
          />
        </div>
      </section>
    </div>
    <div v-else class="app-calendar__month">
      <div v-for="name in weekdays" :key="name" class="mb-text-12 text-on-surface-variant text-center pb-1">{{ name }}</div>
      <section
        v-for="day in days"
        :key="day"
        class="app-calendar__day rounded-lg pa-1 d-flex flex-column ga-1"
        :class="{ 'bg-surface-container-low': day.slice(0, 7) === month }"
        :aria-label="dayLabel(day)"
        data-testid="app-calendar-day"
        @dragover.prevent
        @drop.prevent="drop(day)"
      >
        <div class="mb-text-12" :class="day === today ? 'text-primary' : 'text-on-surface-variant'">{{ Number(day.slice(8)) }}</div>
        <AppBoardCard
          v-for="record in byDay.get(day) || []"
          :key="record.id"
          dense
          :title="titleOf(record)"
          :clickable="Boolean(node.onClick)"
          :movable="movable"
          :day="day"
          @open="open(record)"
          @move="(to) => moveTo(record, to)"
          @drag="dragged = record"
        />
      </section>
    </div>
    <p v-if="shownNote" class="mb-text-12 text-on-surface-variant mt-2 mb-0">{{ shownNote }}</p>
  </v-card>
</template>

<style scoped>
.app-calendar__month {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
}
.app-calendar__day {
  min-height: 96px;
  min-width: 0;
}
</style>
