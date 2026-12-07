import { getCurrentScope, onScopeDispose, watch } from "vue";
import { nameOf } from "../files/filePlaces.js";
import { sendToFolder } from "./filesApi.js";

// Text files up to 200 KB are read so the bot can see them.
const TEXT_TYPES = /^(text\/|application\/(json|xml|csv|x-yaml|javascript))/u;

/** Where a file attached in a chat is kept: the chat's folder (D-112 R6), which everyone who can open the chat can. */
const CHAT_UPLOADS = "/files/chat/Uploads";

/** One file into a chat's folder, through the chat's first bot when it has one: its path there. */
async function uploadTo(chat, file, progress) {
  const botId = chat.bots?.[0]?.botId ?? null;
  return (await sendToFolder(botId == null ? null : String(botId), file, CHAT_UPLOADS, String(chat.id), progress)).path;
}

/**
 * Attach files. Each file is kept in the open chat's folder, so its bots can read any kind and come back to it later; a
 * file the server refuses is left out, and the refusal reported in its own words. A file's card shows the moment it's
 * chosen, with how much has gone up (`uploading`, `progress` in percent), and has its `path` once it's up; the same file
 * chosen again while it's attached goes up once, and `remove` takes a card away, stopping its upload. Add from files attaches files from
 * any place the person can open the same way: each is copied into the chat's Uploads first (the original stays where it
 * was), through `transfer` (useFileTransfer's, which asks before a private chat's file goes where more people see it,
 * and reports a refusal), and a file not copied is left out.
 * @param {{
 *   attachments: import("vue").Ref<Array<Record<string, any>>>,
 *   chat: () => import("../../types.js").Chat | null,
 *   focusComposer: () => void,
 *   onFailure: (error: unknown) => void,
 *   transfer: (request: Record<string, any>) => Promise<string | null>
 * }} options `chat` is the open chat (the composer shows only in one)
 */
export function useComposerFiles({ attachments, chat, focusComposer, onFailure, transfer }) {
  const uploads = new Map();
  // An image's thumbnail (`thumb`), made from the file on the person's device the moment it's chosen, before it's up:
  // an object URL, let go once its card is gone (taken away, sent, or the box emptied for another chat).
  const thumbs = new Map();
  watch(attachments, (list) => {
    const kept = new Set(list.map((entry) => entry.id));
    for (const [id, address] of thumbs) {
      if (kept.has(id)) continue;
      URL.revokeObjectURL(address);
      thumbs.delete(id);
    }
  });
  if (getCurrentScope()) onScopeDispose(() => thumbs.forEach((address) => URL.revokeObjectURL(address)));
  const change = (id, fields) => {
    attachments.value = attachments.value.map((entry) => (entry.id === id ? { ...entry, ...fields } : entry));
  };

  /** A card taken away; one still going up stops. */
  function remove(id) {
    uploads.get(id)?.abort();
    attachments.value = attachments.value.filter((entry) => entry.id !== id);
  }

  /** Every upload still going stops: the composer is emptied (another chat opened). */
  function stopAll() {
    for (const stop of uploads.values()) stop.abort();
  }

  async function addOne(file) {
    if (attachments.value.some((entry) => entry.name === file.name && entry.size === file.size)) return;
    const id = `${file.name}-${file.size}-${Date.now()}`;
    const stop = new AbortController();
    uploads.set(id, stop);
    const thumb = /^image\//u.test(file.type || "") ? URL.createObjectURL(file) : undefined;
    if (thumb) thumbs.set(id, thumb);
    attachments.value = [...attachments.value, { id, name: file.name, size: file.size, type: file.type, uploading: true, progress: 0, ...(thumb ? { thumb } : {}) }];
    try {
      const readable = (TEXT_TYPES.test(file.type) || /\.(md|txt|csv|json|ya?ml)$/iu.test(file.name)) && file.size <= 200000;
      const text = readable ? await file.text() : null;
      const path = await uploadTo(chat(), file, { onProgress: (progress) => change(id, { progress }), signal: stop.signal });
      change(id, { path, uploading: false, progress: 100, ...(text ? { text } : {}) });
    } catch (error) {
      attachments.value = attachments.value.filter((entry) => entry.id !== id);
      if (!error?.cancelled) onFailure(error);
    } finally {
      uploads.delete(id);
    }
  }

  /**
   * Attaches these files (File objects), all going up at once: the one way files are attached, whether chosen with
   * Attach files, dropped on the chat (D-114, 2026-12-07), taken with the camera or shared in from another app (D-133).
   */
  async function addFileList(files) {
    const chosen = [...files];
    focusComposer();
    await Promise.all(chosen.map(addOne));
  }

  /**
   * Files chosen in the place picker ({ item, path, size }: item is the place, filePlaces.js), copied into this chat
   * (`to`, its place) and attached.
   */
  async function addCopies(chosen, to) {
    for (const file of chosen) {
      const path = await transfer({ mode: "copy", from: file.item, path: file.path, to, folder: CHAT_UPLOADS });
      if (!path) continue;
      attachments.value = [...attachments.value, { id: `${path}-${Date.now()}`, name: nameOf(path), size: file.size, type: "", path }];
    }
    focusComposer();
  }

  return { addFileList, addCopies, remove, stopAll };
}
