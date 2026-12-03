import { computed, onScopeDispose, ref, watch } from "vue";

// Keyed by chat (D-112).
const DRAFTS_KEY = "mercbot.chatDrafts";

function readDrafts() {
  try {
    return JSON.parse(window.localStorage.getItem(DRAFTS_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function writeDrafts(drafts) {
  try {
    window.localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    // Storage unavailable: drafts last for this visit.
  }
}

/** Leaves a draft in a chat from outside the shell (Ask Builder, a view's Ask), for when the shell opens on it. */
export function saveDraft(chatId, line) {
  try {
    window.localStorage.setItem(DRAFTS_KEY, JSON.stringify({ ...readDrafts(), [chatId]: line }));
  } catch {
    // Without storage the chat opens empty.
  }
}

/**
 * Unsent messages, one per chat, kept on this device. `currentChatId` names the open chat, whose draft `currentDraft`
 * reads and writes. `listed` forgets the drafts of chats the person no longer has, so the drafts kept never outgrow
 * their chats: `chatIds` are their chats in use as the page loaded them (hidden ones too), and since the list leaves
 * archived chats out, the chats of the other drafts go to `archivedAmong`, which answers those that are the person's
 * archived chats (one request, chatsApi.archived); only the rest are forgotten, and when it fails every draft stays.
 * @param {{ currentChatId: () => string,
 *   listed?: { chatIds: Iterable<string>, archivedAmong: (chatIds: string[]) => Promise<string[]> } | null }} options
 */
export function useDrafts({ currentChatId, listed = null }) {
  const drafts = ref(readDrafts());
  if (listed) forgetGone(new Set([...listed.chatIds].map(String)), listed.archivedAmong);
  async function forgetGone(inList, archivedAmong) {
    // At most a page of them each time the list loads (the archived chats' page, 100).
    const unlisted = Object.keys(drafts.value).filter((chatId) => !inList.has(chatId)).slice(0, 100);
    if (!unlisted.length) return;
    let kept = [];
    try {
      kept = await archivedAmong(unlisted);
    } catch {
      return;
    }
    const gone = new Set(unlisted.filter((chatId) => !kept.includes(chatId)));
    if (gone.size) drafts.value = Object.fromEntries(Object.entries(drafts.value).filter(([chatId]) => !gone.has(chatId)));
  }
  // A draft left by an app kept open beside the chats, or in a window of its own (Ask Builder, D-185), shows here at once.
  const reread = (event) => {
    if (event.key === DRAFTS_KEY) drafts.value = readDrafts();
  };
  window.addEventListener("storage", reread);
  onScopeDispose(() => window.removeEventListener("storage", reread));

  watch(drafts, writeDrafts, { deep: true });

  const currentDraft = computed({
    get: () => drafts.value[currentChatId()] || "",
    set: (value) => {
      const next = { ...drafts.value };
      if (value) next[currentChatId()] = value;
      else delete next[currentChatId()];
      drafts.value = next;
    }
  });

  return { drafts, currentDraft };
}
