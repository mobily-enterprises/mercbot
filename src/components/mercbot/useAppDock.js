import { computed, onBeforeUnmount, onMounted } from "vue";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { listenToApps, openAppWindow, pathToGo } from "../apps/appEmbed.js";
import { useOpenApps } from "../apps/useOpenApps.js";

/**
 * The home's open apps as the shell shows them (D-185): beside the chats on a computer, over them on a phone. Closing
 * the app on show on a computer shows the one used last of those left, as a browser's tabs do; an app moved to a window
 * of its own, or to the whole page, leaves the panel. A place in Mercbot outside the app that an open app goes to (Ask
 * Builder's chat, a link to a chat) opens here, in the chats, from the panel, the phone's layer or an app's window.
 * @param {{ home: string, router: import("vue-router").Router, phone: () => boolean }} options
 */
export function useAppDock({ home, router, phone }) {
  const paths = usePaths();
  const openApps = useOpenApps(home);
  const { state } = openApps;
  const live = computed(() => [...openApps.live()]);
  const addressOf = (app) => paths.page(app.path);
  const appOf = (slug) => state.apps.find((app) => app.slug === slug) || null;

  /** `slug` closed; on a computer the one used last of those left goes on show. */
  function closeApp(slug, { next = true } = {}) {
    const wasShown = state.active === slug;
    openApps.close(slug);
    const last = [...state.apps].sort((a, b) => b.usedAt - a.usedAt)[0];
    if (next && wasShown && last) openApps.show(last.slug);
  }

  /** The app in a browser window of its own, at the screen it's on, and gone from the panel. */
  function toWindow(slug) {
    const app = appOf(slug);
    if (!app) return;
    openAppWindow(addressOf(app), slug);
    closeApp(slug);
  }

  /** The app as the whole page, at the screen it's on, and gone from the panel. */
  function toPage(slug) {
    const app = appOf(slug);
    if (!app) return;
    closeApp(slug, { next: false });
    router.push(addressOf(app));
  }

  /** A place in Mercbot outside an open app, opened here; on a phone the chats come back on show. */
  function go(path) {
    const where = pathToGo(path);
    if (!where) return;
    if (phone()) openApps.hide();
    router.push(where);
  }
  let stopListening = () => {};
  onMounted(() => {
    stopListening = listenToApps((message) => {
      if (message.action === "go") {
        globalThis.window.focus();
        go(message.path);
      }
    });
  });
  onBeforeUnmount(() => stopListening());

  return { openApps, state, live, go, homeBase: computed(() => paths.page("/").replace(/\/$/u, "")), closeApp, toWindow, toPage };
}
