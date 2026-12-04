import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { appsApi } from "./appsApi.js";
import { useOpenApp, useOpenApps } from "./useOpenApps.js";

/** The page's news that the home's apps changed, on which the sidebar reads them again. */
const APPS_CHANGED = "mercbot:apps-changed";

/**
 * Tells the page the home's apps changed: one pinned, renamed, removed or brought back, its picture or its update, a view
 * retired.
 */
export const appsChanged = () => window.dispatchEvent(new CustomEvent(APPS_CHANGED));

/**
 * The sidebar's Apps section: the person's pinned apps in their order, then the apps whose bot they talk to (D-147), the
 * newest chat first, one row an app, with its chat's news (its id and whether it's unread). A row opens the app the one
 * way an app opens (D-202), with its chat open when the chat has something new.
 * @param {{ apps: object[], pins: string[], chats: object[], here: string, shown?: string, addressOf: (app: object) => string }} home
 *   `chats` the person's app chats (chatDirectory's appChats), `here` the page's path, `shown` the slug of the open app
 *   on show (D-202)
 */
export function sidebarApps({ apps, pins, chats, here, shown = "", addressOf }) {
  const byId = new Map(apps.map((app) => [app.id, app]));
  const chatOf = new Map(chats.map((chat) => [String(chat.botAppId), chat]));
  const ids = [...new Set([...pins, ...chats.map((chat) => String(chat.botAppId))])].filter((id) => byId.has(id));
  return ids.map((id) => {
    const app = byId.get(id);
    const chat = chatOf.get(id) || null;
    const address = addressOf(app);
    const unread = Boolean(chat?.unread);
    return {
      ...app,
      address,
      selected: here === address || here?.startsWith(`${address}/`) || (Boolean(shown) && shown === app.slug),
      chatId: chat?.id ?? null,
      // A row is an app, not a chat (the owner, 2 Dec): its full name and at most an unread dot, never its chat's last
      // line or an "@".
      unread,
      opensChat: unread
    };
  });
}

// readable-check: allow module-state - shared resource: the read of the home's apps the sidebar's parts asking at the same moment share
let joining = null;

/**
 * The home's apps read once for every part asking at the same moment (the sidebar's Apps section and its BotApp Center
 * row as it opens, or as the home's apps change): `{ asked, answer }`. Shared only until the moment ends, so a read
 * asked for later, after a change, is never answered by one started before it.
 */
function readApps() {
  if (!joining) {
    const read = { asked: Date.now(), answer: appsApi.list() };
    joining = read;
    queueMicrotask(() => {
      if (joining === read) joining = null;
    });
  }
  return joining;
}

/**
 * The person's pinned apps (D-35), in their pin order, and the apps whose bot they talk to (D-147), for the sidebar: its
 * Apps section (MercbotChatList) and the compact rail. Read as the sidebar opens and again whenever the home's apps
 * change (appsChanged).
 * @param {{ appChats: () => object[] }} chats the person's app chats as the sidebar has them (chatDirectory's appChats),
 *   none for the rail, which shows pinned apps only
 */
export function usePinnedApps({ appChats }) {
  const route = useRoute();
  const paths = usePaths();
  const openApps = useOpenApps(String(route?.params?.workspaceSlug || ""));
  const apps = ref([]);
  const pins = ref([]);

  async function load() {
    try {
      const { asked, answer } = readApps();
      const result = await answer;
      apps.value = result.apps;
      pins.value = result.pins;
      // An open app the home no longer has (removed, or a slug this device kept that it never had) leaves the bar (D-202);
      // one opened while the read ran (made then, so not in it) stays.
      openApps.keepKnown(result.apps.map((app) => app.slug), asked);
    } catch {
      apps.value = [];
    }
  }
  const addressOf = (app) => paths.page(`/apps/${app.slug}`);
  /** Each app the section lists, with whether it's the one open now. */
  const pinned = computed(() => sidebarApps({ apps: apps.value, pins: pins.value, chats: appChats(), here: route?.path || "", shown: openApps.state.active, addressOf }));
  // An app opens on its own screen, its icon in the bar (D-202), and stays open there, at its last screen; one not open
  // yet whose chat has something new opens with its chat.
  const openApp = useOpenApp();
  const screenOf = (app) => (!openApps.state.apps.some((each) => each.slug === app.slug) && app.opensChat ? `/apps/${app.slug}?chat=1` : "");
  const open = (app) => openApp(app, screenOf(app));
  // Its row pressed (the main button), its page starts loading, so the click that follows shows it sooner (Speed pass);
  // a press the browser takes for a scroll lets it go.
  const press = (app, event) => {
    if (event?.button === 0) openApps.press(app, screenOf(app));
  };
  const letGo = (app) => openApps.letGo(app.slug);

  onMounted(() => {
    load();
    window.addEventListener(APPS_CHANGED, load);
  });
  onBeforeUnmount(() => window.removeEventListener(APPS_CHANGED, load));
  return { pinned, open, press, letGo };
}
