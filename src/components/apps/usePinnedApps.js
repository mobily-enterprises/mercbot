import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { appsApi, errorText } from "./appsApi.js";
import { useOpenApp, useOpenApps } from "./useOpenApps.js";

/** The page's news that the home's apps changed, on which the sidebar reads them again. */
export const APPS_CHANGED = "mercbot:apps-changed";

/**
 * Tells the page the home's apps changed: one pinned, renamed, removed or brought back, its picture or its update, a view
 * retired.
 */
export const appsChanged = () => window.dispatchEvent(new CustomEvent(APPS_CHANGED));

/**
 * The sidebar's Apps section, for everyone in the home (D-35, 2026-12-07): the home's pinned apps in their order, then
 * the home's other apps in BotApp Center's order (the home's list, by name), each live app, never a view or an app not
 * published yet, and the apps whose bot the person talks to (D-147); one row an app, with its chat's news (its id and
 * whether it's unread). A row opens the app the one way an app opens (D-202), with its chat open when the chat has
 * something new.
 * @param {{ apps: object[], pins: string[], chats: object[], here: string, shown?: string, addressOf: (app: object) => string }} home
 *   `apps` the home's list as BotApp Center has it, `pins` the home's pins, `chats` the person's app chats
 *   (chatDirectory's appChats), `here` the page's path, `shown` the slug of the open app on show (D-202)
 */
export function sidebarApps({ apps, pins, chats, here, shown = "", addressOf }) {
  const byId = new Map(apps.map((app) => [app.id, app]));
  const chatOf = new Map(chats.map((chat) => [String(chat.botAppId), chat]));
  const pinned = new Set(pins);
  const listed = (app) => !pinned.has(app.id) && (chatOf.has(app.id) || (app.kind !== "view" && Boolean(app.liveVersionId)));
  const ids = [...pins.filter((id) => byId.has(id)), ...apps.filter(listed).map((app) => app.id)];
  return ids.map((id) => {
    const app = byId.get(id);
    const chat = chatOf.get(id) || null;
    const address = addressOf(app);
    const unread = Boolean(chat?.unread);
    return {
      ...app,
      address,
      pinned: pinned.has(id),
      selected: here === address || here?.startsWith(`${address}/`) || (Boolean(shown) && shown === app.slug),
      chatId: chat?.id ?? null,
      // A row is an app, not a chat (the owner, 2 Dec): its full name and at most an unread dot, never its chat's last
      // line or an "@".
      unread,
      opensChat: unread
    };
  });
}

const sameRow = (was, row) => {
  const keys = Object.keys(row);
  return keys.length === Object.keys(was).length && keys.every((key) => Object.is(was[key], row[key]));
};

/**
 * The rows sidebarApps made, each the one it was (`previous`) while nothing in it changed, and the list itself when no
 * row did: the sidebar memoises each row on the row (MercbotChatList's v-memo), so opening another chat or the app next
 * to it draws again only the rows whose look changed (Speed pass, M1-1).
 * @param {object[]} previous the rows as they were
 * @param {object[]} rows sidebarApps' now
 */
function keptRows(previous, rows) {
  const before = new Map(previous.map((row) => [row.id, row]));
  const kept = rows.map((row) => {
    const was = before.get(row.id);
    return was && sameRow(was, row) ? was : row;
  });
  return kept.length === previous.length && kept.every((row, at) => row === previous[at]) ? previous : kept;
}

/** How many rows the Apps section fills before the rest are "N more", as People and Bots show seven. */
export const APPS_SHOWN = 7;

/**
 * The rows the Apps section shows, and how many more the home has (`more`, opening BotApp Center): every pinned app,
 * app chat (D-147) and the app open now, in their places, and the home's other apps until the section holds seven.
 * @param {object[]} rows sidebarApps'
 */
export function shownApps(rows) {
  const shown = [];
  for (const row of rows) {
    if (row.pinned || row.chatId || row.selected || shown.length < APPS_SHOWN) shown.push(row);
  }
  return { shown, more: rows.length - shown.length };
}

// readable-check: allow module-state - shared resource: the read of the home's apps the sidebar's parts asking at the same moment share
let joining = null;

/**
 * The home's apps read once for every part asking at the same moment (the sidebar's Apps section and its BotApp Center
 * row as it opens, or as the home's apps change; a chat's app draft cards as it opens): `{ asked, answer }`. Shared only
 * until the moment ends, so a read asked for later, after a change, is never answered by one started before it.
 */
export function readApps() {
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
 * The home's apps for the sidebar (sidebarApps, shownApps): its Apps section (MercbotChatList) and the compact rail, the
 * rows shown (`pinned`) and how many more (`more`); and whether the person may get more (`canGetApps`, the home's
 * owners and admins, who install apps, as the server says); a read that failed (`problem`, the server's words) and
 * `retry`, which reads them again. Read as the sidebar opens and again whenever the home's
 * apps change (appsChanged): on this page, or from anyone on any server (appsNotices.js).
 * @param {{ appChats: () => object[] }} chats the person's app chats as the sidebar has them (chatDirectory's appChats),
 *   none for the rail
 */
export function usePinnedApps({ appChats }) {
  const route = useRoute();
  const paths = usePaths();
  const openApps = useOpenApps(String(route?.params?.workspaceSlug || ""));
  const apps = ref([]);
  const pins = ref([]);
  const canGetApps = ref(false);
  // The home's apps couldn't be read: the section says so in the server's words, with Try again (`retry`), keeping the
  // rows it showed, rather than seeming to have no apps.
  const problem = ref("");

  // Reads in order: only the newest one's answer (or failure) shows, whichever answers last.
  let reads = 0;
  async function load() {
    const turn = ++reads;
    try {
      const { asked, answer } = readApps();
      const result = await answer;
      if (turn !== reads) return;
      apps.value = result.apps;
      pins.value = result.pins;
      canGetApps.value = result.canManage === true;
      // An open app the home no longer has (removed, or a slug this device kept that it never had) leaves the bar (D-202);
      // one opened while the read ran (made then, so not in it) stays. The rest show their name and picture as read.
      openApps.keepKnown(result.apps, asked);
      problem.value = "";
    } catch (error) {
      if (turn === reads) problem.value = errorText(error, "The home's apps couldn't load.");
    }
  }
  const addressOf = (app) => paths.page(`/apps/${app.slug}`);
  /** Each app's row, with whether it's the one open now, kept while it shows the same (keptRows). */
  const rows = computed((previous = []) => keptRows(previous, sidebarApps({ apps: apps.value, pins: pins.value, chats: appChats(), here: route?.path || "", shown: openApps.state.active, addressOf })));
  /** The rows the section shows, and how many more the home has. */
  const section = computed(() => shownApps(rows.value));
  const pinned = computed(() => section.value.shown);
  const more = computed(() => section.value.more);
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
  return { pinned, more, canGetApps, problem, retry: load, open, press, letGo };
}
