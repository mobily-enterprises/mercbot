import { computed, ref } from "vue";

/**
 * A question asked before an action runs (its `confirm`, AppConfirm): `asking`, what was pressed (null while nothing is
 * asked), and `confirming`, the question's v-model, open while something is asked; closing it forgets what was pressed.
 * For a list row's ⋮ menu (AppList) and a screen's bar actions (AppBarActions), where one question serves every action.
 * `ask(what, opener)` asks for an action picked in a menu, first putting the focus back on the menu's ⋮ (`opener`,
 * MercbotMenu.vue): the question gives the focus back to what had it as it opened (useReturnFocus.js), and the menu's
 * item is gone by the time it closes.
 */
export function useAsking() {
  const asking = ref(null);
  const confirming = computed({
    get: () => asking.value !== null,
    set: (open) => {
      if (!open) asking.value = null;
    }
  });
  /**
   * @param {unknown} what
   * @param {() => HTMLElement | null} opener
   */
  function ask(what, opener) {
    opener()?.focus({ preventScroll: true });
    asking.value = what;
  }
  return { asking, confirming, ask };
}
