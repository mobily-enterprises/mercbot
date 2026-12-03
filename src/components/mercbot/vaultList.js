import { computed, ref, watch } from "vue";
import { accountApi } from "./accountApi.js";

// Settings → Vault's list (D-17): a page of the home's Vault at a time, newest first, of the tab chosen and matching what
// the person searched for, with each tab's count; the server pages, searches and counts (accountService.js vault), so a
// home with thousands of items reads 50 at a time. A search is sent once the person's typing pauses; Show more reads the
// next page.

/** How long typing pauses before the Vault is searched. */
export const SEARCH_PAUSE = 300;

const NO_COUNTS = Object.freeze({ all: 0, login: 0, card: 0, contact: 0 });

/**
 * @param {{ onFailure: (error: unknown) => void }} options what a failed read tells the page
 */
export function useVaultList({ onFailure }) {
  const items = ref([]);
  const counts = ref({ ...NO_COUNTS });
  const tab = ref("all");
  const query = ref("");
  const next = ref(null);
  const loaded = ref(false);
  const loadingMore = ref(false);
  const hasMore = computed(() => Boolean(next.value));
  // The read asked last: an answer to an earlier one (a tab or search the person has moved on from) is left unread.
  let asked = 0;
  let pause = null;

  const params = () => {
    const words = query.value.trim();
    return { ...(tab.value === "all" ? {} : { kind: tab.value }), ...(words ? { q: words } : {}) };
  };

  /** The first page of the tab and search chosen now, with the tabs' counts. */
  async function load() {
    clearTimeout(pause);
    const ask = ++asked;
    try {
      const answer = await accountApi.vault(params());
      if (ask !== asked) return;
      items.value = answer.items;
      next.value = answer.next ?? null;
      counts.value = { ...NO_COUNTS, ...answer.counts };
      loaded.value = true;
    } catch (error) {
      if (ask === asked) onFailure(error);
    }
  }

  /** The page after the ones shown. */
  async function more() {
    if (!next.value || loadingMore.value) return;
    const ask = asked;
    loadingMore.value = true;
    try {
      const answer = await accountApi.vault({ ...params(), after: next.value });
      if (ask !== asked) return;
      items.value = [...items.value, ...answer.items];
      next.value = answer.next ?? null;
    } catch (error) {
      if (ask === asked) onFailure(error);
    } finally {
      loadingMore.value = false;
    }
  }

  watch(tab, load);
  watch(query, () => {
    clearTimeout(pause);
    pause = setTimeout(load, SEARCH_PAUSE);
  });

  const counted = (kind, change) => {
    counts.value = { ...counts.value, all: counts.value.all + change, [kind]: (counts.value[kind] ?? 0) + change };
  };

  /** An item saved here: counted in its tab, and first in the list when the list shows its kind. */
  function added(item) {
    if (tab.value === "all" || tab.value === item.kind) items.value = [item, ...items.value];
    counted(item.kind, 1);
  }

  /** An item deleted here: out of the list and its tab's count. */
  function removed(item) {
    items.value = items.value.filter((entry) => entry.id !== item.id);
    counted(item.kind, -1);
  }

  return { items, counts, tab, query, loaded, loadingMore, hasMore, load, more, added, removed };
}
