import { ref, watch } from "vue";

/**
 * True from the first time `open` is, on: a dialog loaded and mounted with its first opening, and kept after, so it
 * opens and closes as before (Speed pass): the shell's dialogs, and those an app's chat opens from its cards.
 * @param {import("vue").Ref<boolean>} open
 */
export function openedOnce(open) {
  const opened = ref(false);
  watch(open, (value) => { if (value) opened.value = true; }, { immediate: true, flush: "sync" });
  return opened;
}
