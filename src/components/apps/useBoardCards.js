import { computed, shallowRef } from "vue";
import { homeDay } from "@local/apps/shared";
import { FIELD_REFERENCE, showValue } from "./appRuntime.js";

// What a board, a calendar and a timeline (D-140) share: the part's records as cards, their words, a card's click, and
// moving a card, which the server makes as an edit of its record (runtime.move); the lists are read again either way,
// so a refused move goes back where it was, with the reason in the screen's snackbar. Each shows its query's first page
// (100 records unless the query's limit says), and one with more says so, as a list does: "The first 100 of 250."

/** Whole days from one day (YYYY-MM-DD) to another. */
export const daysApart = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** A day moved by whole days (YYYY-MM-DD). */
export const addDay = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Monday of a day's week (YYYY-MM-DD). */
export const mondayOf = (day) => addDay(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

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
  return { table, cards, loading, partial, shownNote, fieldOf, titleOf, subtitleOf, dayOf, movable, open, move, dragged, dropped };
}
