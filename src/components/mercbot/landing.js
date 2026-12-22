import { waitingOf } from "./waitingMarks.js";

// Landing on what waits (amazing mode, P18, plan item 17, plan-review gaps 4 and 9): Go there on a call, a tapped
// notification and a page opened straight on a chat (layerStack.js's deep entry) all end the same way. Once the room's
// messages are there and its own opening has settled, the conversation goes to what waited for the person (the newest
// card waiting for their answer, else their newest mention), which glows once and takes the focus, so the keyboard and a
// screen reader are where the eye is; never the composer, which on a phone would open the keyboard over it. What waited
// is read from the room's row as it was before it opened (opening reads it), with the messages loaded since.

/**
 * How long after the move began the landing waits, in ms: a chat opening goes to its newest message by itself
 * (useChatScroll.js, which holds the reader at the end for 900 ms after), and the flight in takes MOTION.place.
 */
export const LAND_AFTER_MS = 950;
/** How long a landing looks for its message on the page, in ms, and how often. */
const LOOKS_FOR_MS = 3000;
const LOOKS_EVERY_MS = 100;
/** How long the glow shows. */
export const GLOW_MS = 600;

/**
 * The chat a tapped notification opens: its address's `chat`, for one of Mercbot's own paths alone; "" for none.
 * @param {string} url
 */
export function chatOfTap(url) {
  const address = String(url || "");
  if (!address.startsWith("/") || address.startsWith("//")) return "";
  return new URLSearchParams(address.split("?")[1]?.split("#")[0] || "").get("chat") || "";
}

/**
 * The message to land on in a chat: what waits for the person there (waitingMarks.js waitingOf's target, read from the
 * row as it was before the chat opened and the messages loaded since), or null when nothing does.
 * @param {object} row the chat's row before it opened
 * @param {Array<object>} messages
 * @param {string} me
 */
export function landingFor(row, messages, me) {
  const info = waitingOf(row, { me, messages });
  return info.waitingCards > 0 || info.mentions > 0 || info.unread ? info.target : null;
}

/**
 * The landing expected next: `expect(chatId, row)` as a move to that chat starts (a call's Go there, a notification
 * tapped, a page opened on it), with its row as it is then; `arrived({ chatId, messages })` as a chat's messages show,
 * which lands once, on that chat alone, `land(messageId, wait)` called with how much longer to wait for its opening to
 * settle. A move to another chat meanwhile replaces it.
 * @param {{ me: () => string, land: (messageId: string, wait: number) => unknown, now?: () => number }} options `land`
 *   does it on the page (landOnMessage)
 */
export function createLandings({ me, land, now = Date.now }) {
  let expected = null;
  /** @param {string} chatId @param {object | null} row */
  function expect(chatId, row) {
    expected = row ? { chatId: String(chatId), row, at: now() } : null;
  }
  /** @param {{ chatId: string, messages: Array<object> }} shown */
  function arrived({ chatId, messages }) {
    if (!expected || expected.chatId !== String(chatId) || !messages?.length) return;
    const { row, at } = expected;
    expected = null;
    const target = landingFor(row, messages, me());
    if (target) land(target, Math.max(0, at + LAND_AFTER_MS - now()));
  }
  return Object.freeze({
    expect,
    arrived
  });
}

/**
 * Lands on a message on the page: found (looked for a moment while the chat draws), scrolled to the middle, made
 * focusable and focused without scrolling again, and glowing once (`mb-landed`, MercbotRoomCall.vue's), or with a still
 * outline where motion is reduced (`mb-landed--still`). Answers whether it found it.
 * @param {string} messageId
 * @param {{ root?: Pick<Document, "querySelector">, reduced?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
export function landOnMessage(messageId, { root = document, reduced = false } = {}) {
  const selector = `[data-message-id="${String(messageId).replace(/["\\]/gu, "")}"]`;
  return new Promise((resolve) => {
    let looked = 0;
    const look = () => {
      const element = root.querySelector(selector);
      if (!element) {
        looked += LOOKS_EVERY_MS;
        if (looked > LOOKS_FOR_MS) resolve(false);
        else setTimeout(look, LOOKS_EVERY_MS);
        return;
      }
      element.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
      if (!element.hasAttribute("tabindex")) element.setAttribute("tabindex", "-1");
      element.focus({ preventScroll: true });
      const glow = reduced ? "mb-landed--still" : "mb-landed";
      element.classList.add(glow);
      setTimeout(() => element.classList.remove(glow), GLOW_MS);
      resolve(true);
    };
    look();
  });
}
