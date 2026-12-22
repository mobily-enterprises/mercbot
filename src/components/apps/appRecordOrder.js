import { computed, shallowRef } from "vue";

// A list or cards in their own order (D-334, shared/pieceOrder.js): with `order` (the number field the piece keeps
// them in order by), each row is dragged onto another to go before or after it, and its ⋮ menu has Move up and Move
// down for the keyboard and phones. A move asks the server (runtime.move, with `{ before: id }` or `{ after: id }`),
// which renumbers the list as shown and reads it again either way, so a refused move goes back where it was. A list
// showing only some of its records (Show more) isn't moved: the server renumbers only the records it shows at once.

/**
 * @param {{ node: Record<string, any>, path: string }} props the part's
 * @param {import("../../types.js").ScreenRuntime} runtime
 * @param {{ rows: import("vue").ComputedRef<Array<Record<string, any>>>, hasMore: import("vue").ComputedRef<boolean> }} list
 *   its rows as shown, and whether more follow them
 */
export function useRecordOrder(props, runtime, { rows, hasMore }) {
  const orders = computed(() => typeof props.node.order === "string" && Boolean(runtime.moves) && !hasMore.value && rows.value.length > 1);
  const placeOf = (record) => rows.value.findIndex((entry) => String(entry?.id) === String(record?.id));
  const canMoveUp = (record) => orders.value && placeOf(record) > 0;
  const canMoveDown = (record) => orders.value && placeOf(record) >= 0 && placeOf(record) < rows.value.length - 1;

  // One move at a time: a second press while the first is on its way does nothing.
  const moving = shallowRef(false);
  async function moveTo(record, to) {
    if (moving.value) return false;
    moving.value = true;
    try {
      return await runtime.move(props.path, record.id, to);
    } finally {
      moving.value = false;
    }
  }
  const moveUp = (record) => (canMoveUp(record) ? moveTo(record, { before: rows.value[placeOf(record) - 1].id }) : false);
  const moveDown = (record) => (canMoveDown(record) ? moveTo(record, { after: rows.value[placeOf(record) + 1].id }) : false);

  // The row being dragged (HTML drag and drop): dropped on a row below it, it goes after that row; above it, before.
  const dragged = shallowRef(null);
  function dragStart(record, event) {
    if (!orders.value) return;
    dragged.value = record;
    // Some browsers drag only what carries data.
    event.dataTransfer.setData("text/plain", String(record.id));
  }
  const dragEnd = () => (dragged.value = null);
  function dropOn(record) {
    const moved = dragged.value;
    dragged.value = null;
    const from = moved ? placeOf(moved) : -1;
    const at = placeOf(record);
    if (from < 0 || at < 0 || from === at) return false;
    return moveTo(moved, from < at ? { after: record.id } : { before: record.id });
  }

  /** What a row or card is given to be dragged and dropped on (v-bind): nothing in a list that isn't moved. */
  const rowDrag = (record) => (orders.value
    ? {
        draggable: "true",
        onDragstart: (event) => dragStart(record, event),
        onDragend: dragEnd,
        onDragover: (event) => event.preventDefault(),
        onDrop: (event) => {
          event.preventDefault();
          return dropOn(record);
        }
      }
    : {});

  return { orders, canMoveUp, canMoveDown, moveUp, moveDown, moving, dragged, rowDrag };
}
