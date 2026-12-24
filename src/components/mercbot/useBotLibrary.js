import { computed, ref, watch } from "vue";
import { saidByServer } from "./accountApi.js";
import { botsApi } from "./botsApi.js";
import { fileKind, formatSize } from "./filesApi.js";

/** "Today", "Yesterday", or the day as "Mon 3 Nov". */
function dayLabel(iso) {
  const day = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (day.toDateString() === today.toDateString()) return "Today";
  if (day.toDateString() === yesterday.toDateString()) return "Yesterday";
  return day.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/** A Library row's icon. */
export function itemIcon(item) {
  if (item.kind === "page") return "$book2";
  if (item.kind === "view") return "$dashboard";
  if (item.kind === "chart") return "$barChart";
  return fileKind(item.name).icon;
}

/** What a Library entry is, as its hover card names it. */
export function itemType(item) {
  return { page: "Page", view: "View", chart: "Chart", picture: "Picture" }[item.kind] || "File";
}

/**
 * Who can open a page, as its hover card and Share… say (D12, D13): one kept in a chat's folder is for everyone who can
 * open that chat; one in the bot's own folder or the home's is for everyone in the home.
 * @param {string} path the page's file, as /files/chat/…, /files/bot/… or /files/shared/…
 * @param {{ chatName?: string, homeName?: string }} where the name of the chat it was made in, and the home's
 */
export function pageAccess(path, { chatName = "", homeName = "" } = {}) {
  if (String(path).startsWith("/files/chat/")) {
    const readers = chatName ? `Everyone who can open “${chatName}”` : "Everyone who can open its chat";
    return { icon: "$sms", title: readers, text: `${readers} can open it.`, onlyYou: false };
  }
  const home = `Everyone in ${homeName || "the home"}`;
  return { icon: "$group", title: home, text: `${home} can open it.`, onlyYou: false };
}

/** How long ago a Library entry was made, as its row shows it: "now", "5m", "3h", "4d", "2w", "1y". */
export function itemAge(iso, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return days < 365 ? `${Math.floor(days / 7)}w` : `${Math.floor(days / 365)}y`;
}

/**
 * Whether the person may change a Library entry, pinning it or deleting its page: only one of the people of the chat it
 * was made in may (botLibrary.js writableChat), so an entry the server says they aren't in (`inChat: false`, someone
 * reading a public room without joining it) offers neither.
 */
export const changesItem = (item) => item.inChat !== false;

/** Whether a Library entry has a "…" menu: a page always opens and shares; anything else only pins, when it may. */
export const hasItemMenu = (item) => item.kind === "page" || changesItem(item);

/**
 * A Library entry's "…" menu: Pin or Unpin; a page also opens, shares and is deleted
 * (after a confirmation). Pin and Delete only for one of the people of its chat (changesItem).
 * @param {object} item
 * @param {{ open: (item: object) => void, share: (item: object) => void, pin: (item: object) => void, remove: (item: object) => void }} actions
 */
export function libraryMenuItems(item, { open, share, pin, remove }) {
  const changes = changesItem(item);
  const pinItem = { title: item.pinned ? "Unpin" : "Pin", icon: item.pinned ? "$keepOff" : "$keepFilled", run: () => pin(item) };
  if (item.kind !== "page") return changes ? [pinItem] : [];
  const reading = [
    { title: "Open", icon: "$openInNew", run: () => open(item) },
    { title: "Share…", icon: "$iosShare", run: () => share(item) }
  ];
  if (!changes) return reading;
  return [...reading, pinItem, { divider: true }, { title: "Delete", icon: "$delete", danger: true, run: () => remove(item) }];
}

/** A Library row's second line: its kind, or a file's type and size. */
export function itemMeta(item) {
  if (item.kind === "page") return item.summary || "Page";
  if (item.kind === "view") return item.summary || "View";
  if (item.kind === "chart") return "Chart";
  if (item.kind === "picture") return "Picture";
  return `${fileKind(item.name).label} · ${formatSize(item.size || 0)}`;
}

/**
 * A bot card's Library: what the bot made in the chats the person can open (R11), pinned first, then by day with five
 * per day until "Show more". Each row opens its viewer; "…" pins or unpins it, and for a page opens, shares or deletes
 * it. It's read while the tab is open, and again as the open chat's activity changes. A first read that fails is said in
 * place (`libraryProblem`, with the card's Try again: `loadLibrary`), never as an empty Library; a later one keeps the
 * rows shown and is told to `onFailure`. `libraryOlder` says the server left older things out (botLibrary.js: the
 * newest 400 and every pinned one), so the card never shows them as all the bot made.
 * @param {{
 *   bot: () => import("../../types.js").Bot,
 *   tab: import("vue").ComputedRef<string>,
 *   activity: () => string | null,
 *   onFailure: (error: unknown) => void,
 *   onMessages: (changed: { chatId: string | null, messages: object[] }) => void
 * }} options `activity` is the open chat's last activity, or nothing beside another chat; `onMessages` gets the cards a change
 *   rewrote (a deleted page's), with the chat they're in.
 */
export function useBotLibrary({ bot, tab, activity, onFailure, onMessages }) {
  const libraryItems = ref([]);
  const libraryLoaded = ref(false);
  const libraryProblem = ref("");
  const libraryOlder = ref(false);
  const expandedDays = ref(new Set());
  const openItem = ref(null);
  // The page whose Share dialog is open, and the one waiting for its delete to be confirmed.
  const sharingItem = ref(null);
  const pendingDelete = ref(null);
  const itemMenu = ref({ open: false, target: [0, 0], path: "", items: [] });

  /** The Library as the server answered it, for the bot it was asked for. */
  function shown(botId, { items, older }) {
    if (bot().id !== botId) return;
    libraryItems.value = items;
    libraryOlder.value = Boolean(older);
  }

  async function loadLibrary() {
    const botId = bot().id;
    // Try again after a failed read: its rows' shape while it's read again.
    if (libraryProblem.value) {
      libraryProblem.value = "";
      libraryLoaded.value = false;
    }
    try {
      shown(botId, await botsApi.library(botId));
    } catch (error) {
      if (bot().id !== botId) return;
      if (libraryItems.value.length) onFailure(error);
      else libraryProblem.value = saidByServer(error, `${bot().name || "This bot"}'s library didn't load.`);
    }
    if (bot().id === botId) libraryLoaded.value = true;
  }

  const libraryGroups = computed(() => {
    const groups = [];
    const pinned = libraryItems.value.filter((item) => item.pinned);
    if (pinned.length) groups.push({ label: "Pinned", items: pinned, more: 0 });
    for (const item of libraryItems.value.filter((entry) => !entry.pinned)) {
      const label = dayLabel(item.createdAt);
      let group = groups.find((entry) => entry.label === label);
      if (!group) groups.push(group = { label, items: [], more: 0 });
      group.items.push(item);
    }
    return groups.map((group) => {
      const all = group.label === "Pinned" || expandedDays.value.has(group.label);
      return { ...group, shown: all ? group.items : group.items.slice(0, 5), more: all ? 0 : Math.max(0, group.items.length - 5) };
    });
  });

  async function togglePin(item) {
    const botId = bot().id;
    try {
      shown(botId, await botsApi.pinItem(botId, item, !item.pinned));
    } catch (error) {
      onFailure(error);
    }
  }

  async function deletePage() {
    const item = pendingDelete.value;
    pendingDelete.value = null;
    if (!item) return;
    const botId = bot().id;
    try {
      const answer = await botsApi.deletePage(botId, item);
      shown(botId, answer);
      onMessages({ chatId: item.chatId ?? null, messages: answer.messages });
    } catch (error) {
      onFailure(error);
    }
  }

  /** An entry's menu, under its "…" button or at the pointer on a right-click. */
  function openItemMenu(event, item) {
    if (!hasItemMenu(item)) return;
    const box = event.currentTarget.getBoundingClientRect();
    const target = event.type === "contextmenu" ? [event.clientX, event.clientY] : [box.left, box.bottom];
    itemMenu.value = {
      open: true,
      target,
      path: item.path,
      items: libraryMenuItems(item, {
        open: (chosen) => { openItem.value = chosen; },
        share: (chosen) => { sharingItem.value = chosen; },
        pin: togglePin,
        remove: (chosen) => { pendingDelete.value = chosen; }
      })
    };
  }

  watch(() => bot().id, () => {
    libraryLoaded.value = false;
    libraryProblem.value = "";
    libraryItems.value = [];
    libraryOlder.value = false;
    expandedDays.value = new Set();
    sharingItem.value = null;
    pendingDelete.value = null;
  });
  watch([() => bot().id, tab, activity], () => {
    if (tab.value === "library") loadLibrary();
  }, { immediate: true });

  return { libraryItems, libraryLoaded, libraryProblem, libraryOlder, loadLibrary, expandedDays, openItem, libraryGroups, sharingItem, pendingDelete, itemMenu, openItemMenu, deletePage };
}
