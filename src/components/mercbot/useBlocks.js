import { computed, reactive } from "vue";
import { chatsApi } from "./chatsApi.js";
import { currentHome } from "./homeApi.js";

// The people the person blocked in the home they're in (D-227), for the screens that act on it: a person's card
// (Block and Unblock), Settings → General's list, and the chat, which hides a blocked person's messages behind "Show".
// Read once per home, the first time a screen asks, and kept as the server answers each change.

// readable-check: allow module-state - shared resource: the page is in one home, whose block list every screen showing a person or their messages reads
const state = reactive({ home: "", ids: [], loading: null });

/**
 * Reads the home's list when it hasn't been read for the home the page is in. A failed read leaves it empty, and the
 * next screen that asks reads it again.
 */
function ensureRead() {
  const home = currentHome();
  if (!home || state.home === home) return state.loading;
  state.home = home;
  state.ids = [];
  state.loading = chatsApi.blocked()
    .then((answer) => {
      if (state.home === home) state.ids = answer.blocked;
    })
    .catch((error) => {
      if (state.home === home) state.home = "";
      console.warn("The people you blocked couldn't be read; their messages show until the page reads them again.", error);
    })
    .finally(() => {
      state.loading = null;
    });
  return state.loading;
}

/** @param {{ blocked: string[] }} answer */
const take = (answer) => {
  state.ids = answer.blocked;
};

export function useBlocks() {
  ensureRead();
  const blocked = computed(() => new Set(state.ids.map(String)));
  return {
    /** The ids of the people blocked, as a set. */
    blocked,
    /** Whether a person is blocked. @param {string} userId */
    isBlocked: (userId) => blocked.value.has(String(userId)),
    /** Blocks a person, then keeps the list the server answers. Rejects as the request does. */
    block: async (userId) => take(await chatsApi.block(String(userId))),
    /** Unblocks a person, then keeps the list the server answers. Rejects as the request does. */
    unblock: async (userId) => take(await chatsApi.unblock(String(userId)))
  };
}
