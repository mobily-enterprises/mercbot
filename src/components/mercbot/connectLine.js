import { shallowRef } from "vue";

// Amazing mode's one-account card (D-322; the owner, 21 Dec 2026: "the form should literally be the one account line.
// The bot will then offer the list of services"): while amazing mode shows the chat, the shell provides this, and the
// bot's connect card (MercbotConnectLine.vue) holds the Add account step for its one app instead of a Connect button
// that opens the explainer. No lists of accounts, no other apps: one account, signed in from the card. Anywhere else
// there's none, and the card's Connect opens the explainer as it always has.

/**
 * The shell's side of the card: whether it's on, adding an account from a card (`add(card, choice)`, useConnectApps.js
 * connectFromCard), and, for the card being added, `busy` and the server's `problem`.
 * @typedef {{
 *   on: import("vue").Ref<boolean>,
 *   cardId: import("vue").Ref<string>,
 *   busy: import("vue").Ref<boolean>,
 *   problem: import("vue").Ref<string>,
 *   add: (card: object, choice: { plugin: object, label: string, address?: string }) => Promise<void>
 * }} ConnectLine
 */

/** The key the shell provides it under. */
export const CONNECT_LINE_KEY = Symbol("mercbot.connect-line");

/** Off: every connect card has its Connect button. @type {ConnectLine} */
export const NO_CONNECT_LINE = {
  on: shallowRef(false),
  cardId: shallowRef(""),
  busy: shallowRef(false),
  problem: shallowRef(""),
  add: () => Promise.resolve()
};
