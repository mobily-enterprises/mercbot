import { onBeforeUnmount, watch } from "vue";

// The shell's action feedback is JSKIT's snackbar (ShellErrorHost), at the window's foot, where an open chat's composer
// is; Mercbot's shell takes no Vuetify layout room, so nothing lifts it there. Each chat panel publishes how far its
// composer's top edge is from the window's foot, and mercbot.css adds the highest one to the room under a snackbar at the
// bottom, so a message sits just above the composer and the person can write and send while it shows.
const PROPERTY = "--mb-composer-clearance";
const clearances = new Map();

function publish() {
  const style = document.documentElement.style;
  const highest = Math.max(0, ...clearances.values());
  if (highest > 0) style.setProperty(PROPERTY, `${highest}px`);
  else style.removeProperty(PROPERTY);
}

/**
 * Keeps `--mb-composer-clearance` on the page's root while `composer` (a ref to the composer's element) shows: its
 * distance from the window's foot, measured again when the composer or `panel` (the panel's element, whose height
 * changes when something takes room below it) is resized, and when the window is.
 * @param {import("vue").Ref<Element | null>} composer
 * @param {import("vue").Ref<Element | null>} panel
 */
export function useComposerClearance(composer, panel) {
  if (typeof window === "undefined" || typeof ResizeObserver !== "function") return;
  const key = Symbol("composer");
  const measure = () => {
    const element = composer.value;
    if (element) clearances.set(key, Math.max(0, Math.ceil(window.innerHeight - element.getBoundingClientRect().top)));
    else clearances.delete(key);
    publish();
  };
  const resizes = new ResizeObserver(measure);
  watch([composer, panel], (elements, before = []) => {
    before.forEach((element) => element && resizes.unobserve(element));
    elements.forEach((element) => element && resizes.observe(element));
    measure();
  }, { immediate: true, flush: "post" });
  window.addEventListener("resize", measure);
  onBeforeUnmount(() => {
    resizes.disconnect();
    window.removeEventListener("resize", measure);
    clearances.delete(key);
    publish();
  });
}
