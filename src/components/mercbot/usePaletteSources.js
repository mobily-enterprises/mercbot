import { computed, onBeforeUnmount, ref, watch } from "vue";
import { appsApi } from "../apps/appsApi.js";
import { botsApi } from "./botsApi.js";
import { chatsApi } from "./chatsApi.js";
import { toChatRow } from "./chatDirectory.js";
import { pluginsApi } from "./pluginsApi.js";

/**
 * What a search over everything reads beyond the shell's own lists, for the search palette (MercbotSearchPalette.vue)
 * and the Find card (MercbotFindCard.vue) alike: the apps it connects and the home's own apps (BotApps), read with
 * `readApps` as it opens; and, a moment after typing stops, routines and archived chats (from the first letter) and
 * message text and made files (from the second), searched on the server. What couldn't be searched is said
 * (`searchProblem`), never that nothing matches.
 * @param {{ open: import("vue").Ref<boolean>, query: import("vue").Ref<string>, only?: "files" | null }} search `open`
 *   whether it shows; `only: "files"` (the Find card's) searches the server for made files alone, no routines or messages
 */
export function usePaletteSources({ open, query, only = null }) {
  const apps = ref([]);
  // The home's own apps (BotApps), read as it opens.
  const botApps = ref([]);
  const routines = ref([]);
  // The archived chats the server found by the typed letters: the shell's list leaves them out until shown.
  const archivedFound = ref([]);
  const messages = ref([]);
  // Files, charts and pages bots made in the person's chats, found by name before messages.
  const files = ref([]);
  const searching = ref(false);
  // The server's search of routines, archived chats, messages and files didn't answer.
  const searchFailed = ref(false);
  // The apps read as it opens (connected apps and the home's own) didn't answer: read again with the next search, and said
  // until one answers, so an app's name typed meanwhile never reads as matching nothing.
  const appsFailed = ref(false);
  const searchProblem = computed(() => {
    if (!query.value.trim()) return "";
    const failed = [...(appsFailed.value ? ["apps"] : []), ...(searchFailed.value ? ["routines, archived chats, messages and files"] : [])].join(", ");
    return failed ? `${failed[0].toUpperCase()}${failed.slice(1)} couldn't be searched just now. Try again.` : "";
  });
  async function readApps() {
    const [installed, own] = await Promise.all([pluginsApi.installed().catch(() => null), appsApi.list().catch(() => null)]);
    if (installed) apps.value = installed.plugins;
    if (own) botApps.value = own.apps || [];
    appsFailed.value = !installed || !own;
  }

  let timer = null;
  function search(text) {
    clearTimeout(timer);
    routines.value = [];
    archivedFound.value = [];
    messages.value = [];
    files.value = [];
    searchFailed.value = false;
    // Nothing is searched for a search that closed as it took its words (Enter typed while it loaded).
    if (!text.trim() || !open.value) {
      searching.value = false;
      return;
    }
    searching.value = true;
    timer = setTimeout(async () => {
      const [found, tucked] = await Promise.all([
        botsApi.search(text.trim(), { only }).catch(() => null),
        chatsApi.archived({ q: text.trim() }).catch(() => null),
        appsFailed.value ? readApps() : null
      ]);
      if (query.value !== text) return;
      routines.value = found?.routines || [];
      archivedFound.value = (tucked?.chats || []).map(toChatRow);
      messages.value = found?.messages || [];
      files.value = found?.files || [];
      searchFailed.value = !found || !tucked;
      searching.value = false;
    }, 150);
  }
  watch(query, search);
  onBeforeUnmount(() => clearTimeout(timer));

  /** Try again, after a search that didn't answer: the same words searched again, and the apps read again if they didn't come. */
  const retry = () => search(query.value);
  return { apps, botApps, routines, archivedFound, messages, files, searching, searchFailed, appsFailed, searchProblem, readApps, retry };
}
