import { ref, watch } from "vue";
// Forgotten at sign-out, as the drafts are (D-284).
import { SEND_KEY } from "./signOutForgets.js";

/** A message left to send from outside the shell is sent only if its chat opens within this long; after, it's dropped. */
const SEND_WITHIN_MS = 60_000;

function readSend() {
  try {
    const waiting = JSON.parse(window.localStorage.getItem(SEND_KEY) || "null");
    return waiting && typeof waiting.text === "string" ? waiting : null;
  } catch {
    return null;
  }
}

function forgetSend() {
  try {
    window.localStorage.removeItem(SEND_KEY);
  } catch {
    // Nothing kept.
  }
}

// readable-check: allow module-state - shared resource: a message left to send on this page, which its shell sends
const leftHere = ref(0);

/**
 * Leaves a message to send in a chat from outside the shell (Explore the differences, D-162): a request complete as it
 * is, which the shell sends as the chat opens, as if the person had sent it there (useSendFromOutside). It's kept on the
 * device, so an app in a frame of the home's page reaches the shell around it.
 */
export function sendFromOutside(chatId, text) {
  try {
    window.localStorage.setItem(SEND_KEY, JSON.stringify({ chatId: String(chatId), text, at: Date.now() }));
  } catch {
    // Without storage nothing is sent.
  }
  leftHere.value += 1;
}

/**
 * Sends the message left by sendFromOutside once its chat is the open one (`currentChatId`), through the shell's own
 * `send` (useChatActions), so the bots answer it as they answer anything sent there: once, and only within
 * SEND_WITHIN_MS. A chat that didn't open then, or that the person left for another (`addressedChatId` naming another
 * chat) before it opened, is never sent to later, unasked. It looks as the chat changes, as one is left on this page,
 * and when the shell calls `sendWaiting`: as an app in its frame asks to go to a chat, which may be the open one.
 * Another tab is never told, so the request is sent from one page only.
 * @param {{ currentChatId: () => string, addressedChatId: () => string, send: (payload: object) => unknown }} options
 */
export function useSendFromOutside({ currentChatId, addressedChatId, send }) {
  function sendWaiting() {
    const message = readSend();
    const chatId = currentChatId();
    if (!message || !chatId || message.chatId !== chatId) return;
    forgetSend();
    if (Date.now() - Number(message.at || 0) > SEND_WITHIN_MS) return;
    send({ text: message.text, quotes: [], attachments: [], replyTo: null });
  }
  watch(addressedChatId, (chatId) => {
    const message = readSend();
    if (message && message.chatId !== chatId) forgetSend();
  });
  watch([currentChatId, leftHere], sendWaiting, { immediate: true });
  return { sendWaiting };
}
