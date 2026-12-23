import { computed, onScopeDispose, ref, watch } from "vue";
// The drafts are keyed by chat (D-112), and forgotten at sign-out (D-284).
import { DRAFTS_KEY, forgetWithSignOut } from "./signOutForgets.js";

/** Typing in the message box saves the drafts once it pauses this long, not with every key (Speed pass). */
const SAVE_PAUSE_MS = 400;
/** The chats `archivedAmong` is asked about at once: the archived chats' page (chatsApi.archived). */
const ARCHIVED_PAGE = 100;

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

/** Starts a chat's draft from outside the shell (BotApp Center's Create an app, D-235), unless one is begun there. */
export function startDraft(chatId, line) {
  if (!String(readDrafts()[chatId] ?? "").trim()) saveDraft(chatId, line);
}

/**
 * Unsent messages, one per chat, kept on this device. `currentChatId` names the open chat, whose draft `currentDraft`
 * reads and writes. `listed` forgets the drafts of chats the person no longer has, so the drafts kept never outgrow
 * their chats: `chatIds` are their chats in use as the page loaded them (hidden ones too), and since the list leaves
 * archived chats out, the chats of the other drafts go to `archivedAmong`, which answers those that are the person's
 * archived chats (a request for each 100 of them, in turn, chatsApi.archived); only the rest are forgotten, and when
 * any request fails every draft stays.
 * @param {{ currentChatId: () => string,
 *   listed?: { chatIds: Iterable<string>, archivedAmong: (chatIds: string[]) => Promise<string[]> } | null }} options
 */
export function useDrafts({ currentChatId, listed = null }) {
  const drafts = ref(readDrafts());
  if (listed) forgetGone(new Set([...listed.chatIds].map(String)), listed.archivedAmong);
  async function forgetGone(inList, archivedAmong) {
    // Every unlisted draft's chat, a page at a time (the archived chats' page, 100), in turn.
    const unlisted = Object.keys(drafts.value).filter((chatId) => !inList.has(chatId));
    if (!unlisted.length) return;
    const kept = [];
    try {
      for (let start = 0; start < unlisted.length; start += ARCHIVED_PAGE) {
        kept.push(...await archivedAmong(unlisted.slice(start, start + ARCHIVED_PAGE)));
      }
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

  // Every change replaces the drafts' object, and is kept on the device once typing pauses (SAVE_PAUSE_MS), or at once as
  // the page goes away or is hidden, or the shell closes: never a key's worth lost.
  let saving = null;
  // Signing out forgets them here too, and this shell saves none back as it closes (D-284).
  let forgotten = false;
  onScopeDispose(forgetWithSignOut(() => {
    forgotten = true;
    clearTimeout(saving);
    saving = null;
    drafts.value = {};
  }));
  const save = () => {
    clearTimeout(saving);
    saving = null;
    if (!forgotten) writeDrafts(drafts.value);
  };
  const saveNow = () => {
    if (saving) save();
  };
  const saveIfHidden = () => {
    if (document.visibilityState === "hidden") saveNow();
  };
  watch(drafts, () => {
    if (forgotten) return;
    clearTimeout(saving);
    saving = setTimeout(save, SAVE_PAUSE_MS);
  });
  window.addEventListener("pagehide", saveNow);
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", saveIfHidden);
  onScopeDispose(() => {
    saveNow();
    window.removeEventListener("pagehide", saveNow);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", saveIfHidden);
  });

  const currentDraft = computed({
    get: () => drafts.value[currentChatId()] || "",
    set: (value) => {
      const next = { ...drafts.value };
      if (value) next[currentChatId()] = value;
      else delete next[currentChatId()];
      drafts.value = next;
    }
  });

  // The drafts the sidebar shows: every chat's but the open one's, whose draft is in its message box and never on its
  // row (MercbotChatList previewText). The same object while only the open chat's draft changes, so typing a message
  // doesn't redraw the sidebar and its rows with each key.
  const othersDrafts = computed((before) => {
    const open = currentChatId();
    const others = Object.fromEntries(Object.entries(drafts.value).filter(([chatId]) => chatId !== open));
    const same = before && Object.keys(before).length === Object.keys(others).length &&
      Object.entries(others).every(([chatId, text]) => before[chatId] === text);
    return same ? before : others;
  });
  return { drafts, currentDraft, othersDrafts };
}
