import { computed } from "vue";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { pathToGo } from "../apps/appEmbed.js";
import { useOpenApps } from "../apps/useOpenApps.js";

/**
 * The home's open apps as the shell shows them (D-185, D-202): each in the bar at the foot of the page, the one on show
 * on its own screen above it, and on a computer one kept beside the chats. A place in Mercbot outside the app that an
 * open app goes to (Ask Builder's chat, a link to a chat) opens here, in the chats, which come back on show.
 * @param {{ home: string, router: import("vue-router").Router }} options
 */
export function useAppDock({ home, router }) {
  const paths = usePaths();
  const openApps = useOpenApps(home);
  const { state } = openApps;
  const live = computed(() => [...openApps.live()]);
  // The app kept beside the chats, as the bar lists it, or null.
  const besideApp = computed(() => state.apps.find((app) => app.slug === state.beside) || null);
  // The app on show on its own screen (in amazing mode, on the stage), as the bar lists it, or null.
  const onShow = computed(() => state.apps.find((app) => app.slug === state.active) || null);
  // The app pressed in the sidebar or the bar, about to open, whose frame the bar starts as it's pressed (Speed pass).
  const pressed = computed(() => openApps.pressing.value?.app || null);
  /** An open app's button in the bar pressed: its page starts loading before the tap shows it. */
  const press = (slug) => {
    const app = state.apps.find((each) => each.slug === slug);
    if (app) openApps.press(app);
  };

  /** A place in Mercbot outside an open app, opened here, the chats back on show. */
  function go(path) {
    const where = pathToGo(path);
    if (!where) return;
    openApps.hide();
    router.push(where);
  }

  return {
    openApps,
    state,
    live,
    besideApp,
    onShow,
    pressed,
    press,
    go,
    homeBase: computed(() => paths.page("/").replace(/\/$/u, ""))
  };
}
