import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { homeDay } from "@local/apps/shared";
import { FIELD_REFERENCE, showValue } from "./appRuntime.js";

// What a board, a calendar and a timeline (D-140) share: the part's records as cards, their words, a card's click, and
// moving a card, which the server makes as an edit of its record (runtime.move); the lists are read again either way,
// so a refused move goes back where it was, with the reason in the screen's snackbar. Each shows its query's first page
// (100 records unless the query's limit says), and one with more says so, as a list does: "The first 100 of 250." A
// calendar's or timeline's page is of the days it shows (showDays), when only such parts read its query.

// A calendar's or timeline's day is read again each minute while it's open, as the app's other clocks are (a chat's
// details), so today moves on as midnight passes in the home's time zone.
const TODAY_EVERY_MS = 60 * 1000;
const todayNow = () => homeDay(new Date().toISOString());

/**
 * Today (YYYY-MM-DD) in the home's time zone, moving on at midnight while the part is open; `moved(from, to)` hears each
 * change of day, so a view still on the day it opened on can move with it.
 * @param {(from: string, to: string) => void} moved
 */
export function useToday(moved) {
  const today = ref(todayNow());
  let clock = null;
  onMounted(() => {
    clock = setInterval(() => {
      const now = todayNow();
      if (now === today.value) return;
      const before = today.value;
      today.value = now;
      moved(before, now);
    }, TODAY_EVERY_MS);
  });
  onBeforeUnmount(() => clearInterval(clock));
  return { today };
}

/**
 * @param {{ node: Record<string, any>, path: string }} props the part's
 * @param {import("../../types.js").ScreenRuntime} runtime
 */
export function useBoardCards(props, runtime) {
  const queryName = computed(() => runtime.referenced(props.node.rows));
  const table = computed(() => runtime.queryTable(queryName.value));
  const cards = computed(() => (Array.isArray(runtime.data[queryName.value]) ? runtime.data[queryName.value] : []));
  const loading = computed(() => runtime.loading.has(queryName.value));
  const total = computed(() => runtime.lists?.[queryName.value]?.total ?? null);
  /** Whether the part shows only some of its query's records: its counts are then not the whole table's. */
  const partial = computed(() => !loading.value && Number.isInteger(total.value) && total.value > cards.value.length);
  /** "The first N of M." under a part that shows only some of its records; "" when it shows them all. */
  const shownNote = computed(() => (partial.value ? `The first ${cards.value.length} of ${total.value}.` : ""));
  /** The part's field named by a setting (groupBy, date, start, end), or null. */
  const fieldOf = (key) => table.value?.fields.find((field) => !field.obsolete && field.key === props.node[key]) || null;
  const words = (setting, record) => {
    // A plain field shows as its type does, as a list's lines do: a link by its record's name, not its id (D-198).
    const key = FIELD_REFERENCE.exec(String(setting ?? ""))?.[1];
    const field = key && table.value?.fields.find((entry) => !entry.obsolete && entry.key === key);
    if (field) return record?.[key] === null || record?.[key] === undefined || record?.[key] === "" ? "" : String(showValue(field, record[key]));
    const value = runtime.evaluate(setting, runtime.rowScope(props.node.rows, record));
    return value === undefined || value === null || value === "" ? "" : String(value);
  };
  /** A setting's words on a card (its title's, subtitle's, chip's): "" when it says nothing for this record. */
  const wordsOf = words;
  const titleOf = (record) => words(props.node.title, record) || `#${record.id}`;
  const subtitleOf = (record) => (props.node.subtitle ? words(props.node.subtitle, record) : "");
  /** The day a card's date or start (`key`) is on, in the home's time zone; "" without one. */
  const dayOf = (record, key) => homeDay(record?.[props.node[key]]);
  const movable = computed(() => runtime.moves && props.node.move !== false);
  const open = (record) => props.node.onClick && runtime.run(`${props.path}/onClick`, { row: record.id });
  const move = (record, to) => runtime.move(props.path, record.id, to);
  // The card being dragged (HTML drag and drop); its menu moves it without dragging (keyboards, phones).
  const dragged = shallowRef(null);
  const dropped = () => {
    const record = dragged.value;
    dragged.value = null;
    return record;
  };
  return { queryName, table, cards, loading, partial, shownNote, fieldOf, wordsOf, titleOf, subtitleOf, dayOf, movable, open, move, dragged, dropped };
}
