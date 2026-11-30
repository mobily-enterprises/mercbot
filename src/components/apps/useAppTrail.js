import { computed } from "vue";
import { useShellNavigationRuntime } from "@jskit-ai/shell-web/client/navigation/useShellNavigation";
import { screenAt } from "./appNavigation.js";

/**
 * The screens of JSKIT's trail in the app at `base()` (D-168), oldest first, for the destination a screen below the
 * top level belongs to (`destinationOf`): each step's screen, the app's first screen (`home()`) for the app's own
 * address, and null for a step outside the app.
 * @param {() => string} base The app's address, `/w/<home>/apps/<slug>`.
 * @param {() => string | undefined} home
 */
export function useAppTrail(base, home) {
  const { trail } = useShellNavigationRuntime();
  return computed(() => trail.value.map((step) => {
    const key = screenAt(step.path, base());
    return key === "" ? home() ?? null : key;
  }));
}
