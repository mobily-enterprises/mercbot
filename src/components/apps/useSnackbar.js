import { computed, reactive } from "vue";

/**
 * A screen's confirmation snackbar and the one way to show it: `notify(text, color, action)`. `action`
 * ({ label, run }) is the snackbar's one button, such as Undo for what can be taken back; none without it. `timeout` is
 * how long it stays, the same on every Apps screen: a confirmation 3 seconds, one with Undo 5 (as a list's Undo), and
 * what went wrong, often naming what to do next, 10 (Material 3's longest).
 */
export function useSnackbar() {
  const snackbar = reactive({ open: false, text: "", color: undefined, action: null });
  const notify = (text, color, action = null) => Object.assign(snackbar, { open: true, text, color, action });
  const timeout = computed(() => (snackbar.color === "error" ? 10000 : snackbar.action ? 5000 : 3000));
  return { snackbar, notify, timeout };
}
