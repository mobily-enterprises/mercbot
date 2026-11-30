import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { PANES, WIDTHS, listPaneOf, paneParams, partsIn, screenParts, snackbarBottom, textOnly } from "./appPanes.js";

const sameParams = (one, other) => JSON.stringify(one || {}) === JSON.stringify(other || {});

/**
 * An app frame's canonical layouts (D-170, Material 3), by the width the app's area has beside the open chat: on an
 * expanded window (840 and over) a detail beside the list it was opened from, through that list's own screen runtime
 * (`paneRuntime`), and a screen's supporting content beside it; on compact and medium each screen alone, its supporting
 * content not shown (it repeats what the screen shows, so under it only adds length) unless the part says it goes
 * below (`"narrow": "below"`, D-170 amended), then under it. Also the screen's bar actions and where every app snackbar sits (`--app-snackbar-bottom`).
 * @param {object} frame
 * @param {import("vue").Ref<any>} frame.definition
 * @param {import("vue").Ref<any>} frame.runtime The screen on show's runtime.
 * @param {import("vue").Ref<Record<string, string>>} frame.shownParams Its params.
 * @param {import("vue").Ref<number>} frame.areaWidth The app's area's width: the window's, less the open chat's.
 * @param {import("vue").Ref<number>} frame.displayWidth
 * @param {import("vue").Ref<string | null>} frame.navKind The navigation on show (appNavigation.js).
 * @param {import("vue").Ref<Array<string | null>>} frame.trail The screens of JSKIT's trail in the app.
 * @param {import("vue").EffectScope} frame.scope Where a pane's watcher of its values runs (the frame's).
 * @param {(key: string, params: Record<string, string>) => any} frame.create Makes a screen runtime.
 */
export function useAppPanes({ definition, runtime, shownParams, areaWidth, displayWidth, navKind, trail, scope, create }) {
  const paneRuntime = shallowRef(null);
  const paneShownParams = ref({});
  const paneRuns = ref(0);
  let stopFollowing = null;

  const expanded = computed(() => areaWidth.value >= WIDTHS.expanded);
  const listWidth = computed(() => (areaWidth.value >= WIDTHS.large ? PANES.listLarge : PANES.list));

  /** The list pane a screen with these params shows beside (list-detail), else null: the runtime on show reused. */
  function paneFor(key, params) {
    const paneKey = listPaneOf(definition.value, key, { expanded: expanded.value, from: trail.value.at(-1) ?? null });
    if (!paneKey) return null;
    const wanted = paneParams(definition.value, paneKey, params);
    if (paneRuntime.value?.screenKey === paneKey && sameParams(paneShownParams.value, wanted)) return { made: paneRuntime.value, params: wanted, fresh: false };
    if (runtime.value?.screenKey === paneKey && sameParams(shownParams.value, wanted)) return { made: runtime.value, params: wanted, fresh: false };
    return { made: create(paneKey, wanted), params: wanted, fresh: true };
  }
  /** The list pane's runtime when it is the screen opening now with these params (Up from its detail), else null. */
  const paneShowing = (key, params) => (paneRuntime.value?.screenKey === key && sameParams(paneShownParams.value, params) ? paneRuntime.value : null);
  /** Shows a pane (or none), its watcher of its values following it; one already on show stays as it is. */
  function showPane(pane) {
    if (paneRuntime.value === (pane?.made ?? null)) return;
    stopFollowing?.();
    stopFollowing = null;
    paneRuntime.value = pane?.made ?? null;
    paneShownParams.value = pane?.params ?? {};
    if (pane) stopFollowing = scope.run(() => pane.made.followState());
    paneRuns.value += 1;
  }
  /** No pane any more: its reads stop with it. */
  function closePane() {
    paneRuntime.value?.stop();
    showPane(null);
  }
  onBeforeUnmount(closePane);

  const shownParts = computed(() => screenParts(runtime.value?.screen));
  const shows = (part) => part && (part.node.showIf === undefined || runtime.value.evaluate(part.node.showIf) === true);
  const goesBelow = (part) => part?.node.narrow === "below";
  const supportingBeside = computed(() => shows(shownParts.value.supporting) && partsIn(shownParts.value.supporting).length > 0 && expanded.value && !paneRuntime.value);
  // Its parts where they show: beside the screen, or under it when the part says so; else none.
  const supporting = computed(() => (shows(shownParts.value.supporting) && (supportingBeside.value || goesBelow(shownParts.value.supporting)) ? partsIn(shownParts.value.supporting) : []));
  const supportingLabel = computed(() => String(runtime.value?.evaluate(shownParts.value.supporting?.node.label) ?? "") || "More on this screen");
  const barActionsPart = computed(() => (shows(shownParts.value.actions) ? shownParts.value.actions : null));
  // A screen of words alone reads at a comfortable measure; any other fills its pane.
  const reading = computed(() => textOnly(shownParts.value.main));
  const hasFab = computed(() => shownParts.value.main.some((part) => part.node?.type === "fab"));

  // The list pane's parts: its screen's content, then its supporting content under it when that goes below on a narrow
  // window (the pane is one); its bar actions are its own page's.
  const paneParts = computed(() => {
    const parts = screenParts(paneRuntime.value?.screen);
    return [...parts.main, ...(goesBelow(parts.supporting) ? partsIn(parts.supporting) : [])];
  });
  const paneTitle = computed(() => (definition.value?.navigation?.items || []).find((item) => item.screen === paneRuntime.value?.screenKey)?.label || "List");
  const paneHasFab = computed(() => Boolean(paneRuntime.value) && paneParts.value.some((part) => part.node?.type === "fab"));
  // Its FAB floats at the pane's own foot, on its right (Material 3): this far from the window's right edge.
  const paneFabRight = computed(() => Math.max(0, displayWidth.value - (navKind.value === "rail" ? 80 : 0) - listWidth.value));

  // Every app snackbar sits above the phone's navigation bar and a FAB: on the page's root while the app is open, since a
  // snackbar opens over the page, outside the frame.
  const snackbarLift = computed(() => snackbarBottom({ bar: navKind.value === "bar", fab: hasFab.value || paneHasFab.value }));
  watch(snackbarLift, (lift) => {
    if (typeof document !== "undefined") document.documentElement.style.setProperty("--app-snackbar-bottom", lift);
  }, { immediate: true });
  onBeforeUnmount(() => {
    if (typeof document !== "undefined") document.documentElement.style.removeProperty("--app-snackbar-bottom");
  });

  return {
    paneRuntime, paneShownParams, paneRuns, paneFor, paneShowing, showPane, closePane, expanded, listWidth, shownParts, supporting,
    supportingBeside, supportingLabel, barActionsPart, reading, hasFab, paneParts, paneTitle, paneFabRight,
    snackbarLift
  };
}
