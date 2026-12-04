import { computed } from "vue";
import { useDisplay } from "vuetify";

/**
 * Whether the window is a phone's: narrower than 600px, Material 3's compact width and the 599px breakpoint of
 * docs/ui-style.md, section 7. It follows the window as it is resized. Called in a component's setup.
 */
export function usePhone() {
  const display = useDisplay();
  return computed(() => display.width.value < 600);
}
