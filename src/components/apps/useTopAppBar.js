import { onBeforeUnmount, onMounted, ref } from "vue";

/**
 * Material 3's small top app bar in an app's frame (D-168): it stays at the top of the window and takes
 * surface-container once the page scrolls under it (`scrolled`); its height (`height`) is the rail's top.
 * @param {import("vue").Ref<HTMLElement | null>} bar The bar's element.
 */
export function useTopAppBar(bar) {
  const scrolled = ref(false);
  const height = ref(64);
  const onScroll = () => {
    scrolled.value = window.scrollY > 0;
  };
  let observer = null;
  onMounted(() => {
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    if (typeof ResizeObserver !== "function" || !bar.value) return;
    observer = new ResizeObserver(() => {
      height.value = bar.value?.offsetHeight || 64;
    });
    observer.observe(bar.value);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("scroll", onScroll);
    observer?.disconnect();
  });
  return { scrolled, height };
}
