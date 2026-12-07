import { computed, onBeforeUnmount, ref } from "vue";
import { useShellWindowSizeClass } from "@jskit-ai/shell-web/client/composables/useShellWindowSizeClass";
import { isPhoneWidth } from "../mercbot/shellGeometry.js";
import { embedMode } from "./appEmbed.js";

/**
 * Whether an app's navigation is a compact window's, Material 3's bottom bar, or wider, the rail (D-168). It is chosen
 * by the window the person sees: an app's page of its own by its own window's size class (JSKIT's), and an app in a
 * frame of the home's page (D-202) by the home's window, which lays itself out as a phone's or not (shellGeometry.js),
 * since that frame, right of the sidebar or beside the chats, is narrower than the window: under 600px its bottom bar
 * stacked over the home's bar of open apps (D-168, amended 2026-12-07). It follows the home's window as it is resized:
 * the frame is resized with it whenever it crosses a phone's width (the sidebar comes or goes; an app beside the chats
 * exists only on a computer), so the frame's own resize is when to read it again. Called in a component's setup.
 */
export function useNavigationCompact() {
  const view = globalThis.window;
  const { isCompact } = useShellWindowSizeClass();
  if (!view || embedMode({ search: view.location?.search || "", view }).mode !== "panel") return isCompact;
  // The home's page is the same site's, so its window is the frame's to read.
  const homeWidth = ref(view.parent.innerWidth);
  const follow = () => {
    homeWidth.value = view.parent.innerWidth;
  };
  view.addEventListener("resize", follow);
  onBeforeUnmount(() => view.removeEventListener("resize", follow));
  return computed(() => isPhoneWidth(homeWidth.value));
}
