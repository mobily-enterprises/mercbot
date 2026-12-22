import { shallowReactive } from "vue";

/**
 * The chat, as MercbotShell provides it to its parts and to the parts a copy built on Mercbot adds (extensions.js:
 * shellParts, botActions and messageCards), under this key:
 * - appendMessages(chatId, messages) and replaceMessage(chatId, message) show messages a change made or rewrote in a
 *   chat; updateChat(chat) merges a chat's new fields into the list; openChat(chatId) opens a chat; openPerson(userId,
 *   line) opens the person's private chat with another person (made the first time), `line` ready in its message box,
 *   never sent, unless a message is begun there, and answers whether it opened (a failure is said by the shell);
 * - setWork(chatId, text) and playMood(chatId, steps) say what a chat's bots are working on and how they look meanwhile;
 * - showToast(text) confirms a step in the chat; reportFailure(text, cause) explains one that failed;
 * - holdKeys(isOpen) keeps Mercbot's keyboard shortcuts away while `isOpen()` says the part's own dialog is open, and
 *   answers the function that stops that, for when the part goes away; held() says whether any part holds them now,
 *   which Mercbot's own first windows (the notifications question, then the apps tour) also wait for, so a first open
 *   shows one window at a time.
 * @typedef {{
 *   appendMessages: (chatId: string, messages: object[]) => void,
 *   replaceMessage: (chatId: string, message: object) => void,
 *   updateChat: (chat: object) => void,
 *   openChat: (chatId: string) => void,
 *   openPerson: (userId: string, line?: string) => Promise<boolean>,
 *   setWork: (chatId: string, text: string) => void,
 *   playMood: (chatId: string, steps: object[]) => void,
 *   showToast: (text: string) => void,
 *   reportFailure: (text: string, cause?: unknown) => void,
 *   holdKeys: (isOpen: () => boolean) => () => void,
 *   held: () => boolean
 * }} ShellChat
 */
export const MERCBOT_CHAT_KEY = "mercbotChat";
/** Outside a shell, what Mercbot's own first windows read in its place: no part holds the page. */
export const NO_SHELL_HOLDS = Object.freeze({ held: () => false });

/**
 * The parts' holds on the keyboard, behind the chat's holdKeys: `hold(isOpen)` adds one and answers the function that
 * removes it; `held()` says whether any part's dialog is open now, so the shell's shortcuts wait. Reactive: what reads
 * `held()` follows holds added and removed, as well as each one's `isOpen()`.
 */
export function createKeyHolds() {
  const holds = shallowReactive(new Set());
  function hold(isOpen) {
    holds.add(isOpen);
    return () => holds.delete(isOpen);
  }
  function held() {
    return [...holds].some((isOpen) => isOpen());
  }
  return Object.freeze({
    hold,
    held
  });
}

/**
 * The shell's notices, in the snackbar through the app's error runtime: `notify(message, action)` says one, `action`
 * ({ label, handler }) its button, Undo for what can be put back. A newer notice replaces the shell's one still showing or
 * waiting, so two quick changes (Tone set twice) end on the newest words, never queued behind the older; failures and
 * others' notices stay as they are.
 * @param {{ report: (event: object) => { presentationId?: string } | undefined, dismiss: (id: string) => number }} errorRuntime
 */
export function createNotices(errorRuntime) {
  let last = "";
  return function notify(message, action) {
    if (last) errorRuntime.dismiss(last);
    const shown = errorRuntime.report({ source: "mercbot.chat", message, intent: "action-feedback", severity: "success", ...(action?.handler ? { action } : {}) });
    last = shown?.presentationId || "";
  };
}

/**
 * Whether a person's visit to a home with no chats yet shows the intro slides (MercbotIntro.vue): only in their first
 * home (D-36), only when the copy (extensions.js `introSlides`) hasn't first-run screens of its own (D-142), and never
 * in amazing mode (D-322), where Mercbot gets to know the person in the chat instead.
 * @param {number} homeCount how many homes the person has
 * @param {{ introSlides?: boolean }} extensions
 * @param {string} [mode] how the person uses Mercbot on this device (shellPreferences.mode)
 */
export const showsIntroSlides = (homeCount, extensions, mode = "") => mode !== "amazing" && homeCount <= 1 && extensions.introSlides !== false;

/**
 * What a home's page waits for, with its chats, before it shows the shell (extensions.js `beforeShell`): every read the
 * copy asks for, so its shell parts know what to show from their first frame. A read that fails doesn't hold the shell.
 * @param {{ beforeShell?: Array<() => unknown> }} extensions
 * @returns {Promise<void>}
 */
export async function beforeShell(extensions) {
  await Promise.all((extensions.beforeShell || []).map((read) => Promise.resolve().then(read).catch(() => {})));
}

/**
 * The shell's check, as it starts, of what a copy built on Mercbot adds (extensions.js): a copy still written for a
 * shape that's gone stops here, naming the fix, instead of losing its part without a word.
 * @param {Record<string, unknown>} extensions
 */
export function checkExtensions(extensions) {
  if ("teamActions" in extensions) throw new Error("extensions.teamActions is gone: use peopleActions, the People section's +.");
  if ((extensions.peopleActions || []).length > 1) throw new Error("extensions.peopleActions takes at most one: the People section's +.");
}
