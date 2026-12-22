import { computed, reactive, ref } from "vue";
import { SELECTED_MOST, selectActions } from "@local/apps/shared";
import { undoWords } from "./appListItems.js";
import { destructive } from "./appPanes.js";
import { useAsking } from "./useAsking.js";

/**
 * A list's rows picked together (D-334, shared/selectMany.js), Material 3's selection: Select starts it, each row's
 * checkbox (or a tap on the row) picks it, the selection's bar says how many are picked and holds the actions, and an
 * action runs its steps once with the ids of the rows picked (at most SELECTED_MOST), asking first when it has `confirm`
 * (its words a formula of `rows`, in AppConfirm), then ends the selection; one with `undo` says what happened in its
 * own snackbar with Undo, run on the same rows. Only rows the list still shows stay picked, so a list read again (a
 * filter, a search) never acts on rows it no longer shows.
 * @param {{ node: Record<string, any>, path: string }} props The list's node and its place in the screen.
 * @param {{ runtime: import("../../types.js").ScreenRuntime, rows: import("vue").ComputedRef<Record<string, any>[]>,
 *   rowScope: (record: Record<string, any>) => { values: { row: Record<string, any> } } }} list the list's own plumbing
 *   (appRecordParts.js)
 */
export function useSelectMany(props, { runtime, rows, rowScope }) {
  const actions = computed(() => selectActions(props.node).map(([action, index]) => ({ ...action, index })));
  const selectable = computed(() => actions.value.length > 0);
  const selecting = ref(false);
  const picked = reactive(new Set());
  const idOf = (record) => String(record?.id ?? "");
  const chosen = computed(() => rows.value.filter((record) => picked.has(idOf(record))));
  const pickedCount = computed(() => chosen.value.length);
  const isPicked = (record) => picked.has(idOf(record));
  // Every row shown, up to the most one action takes, picked or not.
  const pickable = computed(() => rows.value.slice(0, SELECTED_MOST));
  const allPicked = computed(() => pickable.value.length > 0 && pickable.value.every(isPicked));

  function startSelecting() {
    selecting.value = true;
  }
  function stopSelecting() {
    selecting.value = false;
    picked.clear();
  }
  function togglePicked(record) {
    const id = idOf(record);
    if (picked.has(id)) picked.delete(id);
    else if (chosen.value.length < SELECTED_MOST) picked.add(id);
  }
  function pickAll() {
    if (allPicked.value) picked.clear();
    else for (const record of pickable.value) picked.add(idOf(record));
  }

  // The rows picked as an action's formulas see them: `rows`, their formula records.
  const rowsScope = () => ({ variables: { rows: "list" }, values: { rows: chosen.value.map((record) => rowScope(record).values.row) } });
  const { asking, confirming, ask } = useAsking();
  const question = computed(() => (asking.value ? String(runtime.evaluate(asking.value.confirm, rowsScope()) ?? "") : ""));
  const asksDanger = computed(() => Boolean(asking.value && destructive(asking.value.do)));
  const running = ref(null);
  const undo = reactive({ open: false, label: "", place: "", rows: [] });

  async function runAction(action) {
    const ids = chosen.value.map(idOf);
    if (!ids.length || running.value !== null) return;
    running.value = action.index;
    let said;
    try {
      said = await runtime.run(`${props.path}/select/actions/${action.index}/do`, { rows: ids, saysItself: Boolean(action.undo) });
    } finally {
      running.value = null;
    }
    if (!said) return;
    stopSelecting();
    if (action.undo) Object.assign(undo, { open: true, label: undoWords(said, action.label, `${ids.length} picked`), place: `select/actions/${action.index}/undo`, rows: ids });
  }
  /**
   * @param {Record<string, any>} action
   * @param {() => HTMLElement | null} opener what has the focus as the question opens, which it gives it back to
   */
  function pressSelected(action, opener) {
    if (action.confirm) ask(action, opener);
    else return runAction(action);
  }
  const confirmSelected = () => runAction(asking.value);
  function undoSelected() {
    undo.open = false;
    runtime.run(`${props.path}/${undo.place}`, { rows: undo.rows });
  }

  return {
    actions,
    selectable,
    selecting,
    pickedCount,
    isPicked,
    allPicked,
    startSelecting,
    stopSelecting,
    togglePicked,
    pickAll,
    confirming,
    question,
    asking,
    asksDanger,
    running,
    undo,
    pressSelected,
    confirmSelected,
    undoSelected
  };
}
