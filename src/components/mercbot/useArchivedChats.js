import { ref } from "vue";
import { chatsApi } from "./chatsApi.js";

/**
 * The person's archived chats (D-101), which the list at open leaves out and counts (`count`, its archivedCount): read
 * into the store a page at a time when the sidebar's Archived chats opens (`load`) and on its Show more (`load({ more:
 * true })`). A chat of theirs archived, unarchived or deleted reads the first page again, with the count (`changed`); a
 * list read again says the count (`counted`).
 * @param {{ store: import("../../types.js").ChatMessages, count?: number }} options
 */
export function useArchivedChats({ store, count = 0 }) {
  const archivedCount = ref(count);
  // The `after` of the page after those read, null once the last is; and whether the first was read.
  const next = ref(null);
  const loaded = ref(false);
  let reading = null;

  function load({ more = false } = {}) {
    if (reading) return reading;
    if (more ? !next.value : loaded.value) return Promise.resolve();
    reading = chatsApi.archived(more ? { after: next.value } : {})
      .then((page) => {
        store.takeChats(page.chats);
        next.value = page.next;
        loaded.value = true;
        if (page.archivedCount != null) archivedCount.value = page.archivedCount;
      })
      .finally(() => { reading = null; });
    return reading;
  }

  async function changed() {
    await reading?.catch(() => {});
    loaded.value = false;
    return load();
  }

  const counted = (value) => {
    if (value != null) archivedCount.value = value;
  };

  return { archivedCount, more: next, load, changed, counted };
}
