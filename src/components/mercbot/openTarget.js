import { shallowRef } from "vue";

// Opening what Mercbot was asked to open (plan items 19 and 37): his go_to and show_card post a line, for the person who
// asked alone, with an Open chip (`body.open: { target, params, label? }`), and tell that person's own pages to open it
// now (the "nudge" news on bot-events, `{ chatId, open, line, homeId }`). Both open it the one way here, through the
// shell's own ways of opening each thing (`ways`): the place or the card Classic's own button opens, so the server's
// rules on who may open what are Classic's. A nudge acts only on a page still showing the chat the person asked in, its
// composer empty and unfocused, in amazing mode (the plan's nudge rule); otherwise the chip stays for them to press.

/**
 * The shell's ways of opening things, as openTarget uses them; `amazing` says which mode's: amazing mode's cards, or the
 * nearest of Classic's own.
 * @typedef {{
 *   amazing: boolean,
 *   currentChatId: () => string,
 *   selectChat: (chatId: string) => unknown,
 *   showPage: (page: { path: string, botId: string, chatId: string | null }) => unknown,
 *   openApp: (slug: string) => unknown,
 *   openHome: (slug: string) => unknown,
 *   roomCard: (tab?: string) => unknown,
 *   details: () => unknown,
 *   putFiles: (chatId: string) => unknown,
 *   botCard: (botId: string) => unknown,
 *   personCard: (userId: string) => unknown,
 *   member: (key: string) => unknown,
 *   peopleCard: () => unknown,
 *   invite: () => unknown,
 *   settings: (section?: string) => unknown,
 *   accounts: () => unknown,
 *   connectApps: () => unknown,
 *   menu: () => unknown,
 *   account: () => unknown,
 *   appsHome: () => unknown,
 *   search: (query: string) => unknown,
 *   findCard: (query: string) => unknown,
 *   setup: () => unknown
 * }} OpenWays
 */

/** @typedef {{ target: string, params?: Record<string, string>, label?: string }} OpenAsked */

/** The places go_to takes the person to: a move Mercbot announces before it plays. The rest are show_card's cards. */
export const PLACE_TARGETS = Object.freeze(["chat", "den", "quiet", "app", "page", "home"]);

/**
 * The invitation card's email as show_card filled it in (`{ email }`), or null: the card reads it as it opens, and
 * only the person's own Send ever sends it.
 */
// readable-check: allow module-state - shared resource: the page's one invitation card, which reads what Mercbot filled in
export const invitePrefill = shallowRef(null);

/**
 * A page's Share or Versions asked for (`{ path, botId, chatId, panel }`), or null: the page, opening on it, opens that
 * panel (askedPagePanel) and clears it.
 */
// readable-check: allow module-state - shared resource: the page's one open page, which opens the panel Mercbot asked for
export const pagePanelAsked = shallowRef(null);

/**
 * The panel asked of the page shown (`page`: its path, bot and chat): "share", "versions", or "" when what was asked is
 * for another page or nothing was.
 * @param {{ path: string, botId: string, chatId?: string | null, panel: string } | null} asked
 * @param {{ path: string, botId: string, chatId?: string | null }} page
 */
export function askedPagePanel(asked, page) {
  if (!asked) return "";
  const same = asked.path === page.path && String(asked.botId) === String(page.botId) && String(asked.chatId ?? "") === String(page.chatId ?? "");
  return same ? asked.panel : "";
}

const pageOf = ({ path, botId, chatId = null }) => ({ path: String(path), botId: String(botId), chatId: chatId == null ? null : String(chatId) });

/** The chat named open first, when another is, then `then`: a room's card is the card of the room open. */
async function inChat(chatId, ways, then) {
  if (String(chatId) !== ways.currentChatId()) await ways.selectChat(String(chatId));
  return then();
}

/** Each target, opened: the place (go_to) or the card (show_card) Classic's own button opens, in the mode shown. */
const OPENERS = {
  // go_to's places: a room (any chat), a bot's den and a quiet corner (made the first time, as Message makes them), an
  // app, a page of the bot's files, another home of the person's.
  chat: ({ chatId }, ways) => ways.selectChat(String(chatId)),
  den: ({ botId }, ways) => ways.selectChat(`bot:${botId}`),
  quiet: ({ userId }, ways) => ways.selectChat(`person:${userId}`),
  app: ({ slug }, ways) => ways.openApp(String(slug)),
  page: (params, ways) => ways.showPage(pageOf(params)),
  home: ({ slug }, ways) => ways.openHome(String(slug)),
  // show_card's cards.
  room: ({ chatId }, ways) => inChat(chatId, ways, () => (ways.amazing ? ways.roomCard() : ways.details())),
  files: ({ chatId }, ways) => (ways.amazing ? ways.putFiles(String(chatId)) : inChat(chatId, ways, () => ways.details())),
  bot: ({ botId }, ways) => (ways.amazing ? ways.botCard(String(botId)) : ways.member(`bot:${botId}`)),
  person: ({ userId }, ways) => (ways.amazing ? ways.personCard(String(userId)) : ways.member(`person:${userId}`)),
  // Classic has no People card: Find anything lists the home's people.
  people: (_params, ways) => (ways.amazing ? ways.peopleCard() : ways.search("")),
  invite: ({ email = "" }, ways) => {
    invitePrefill.value = email ? { email: String(email) } : null;
    return ways.invite();
  },
  settings: ({ section = "" }, ways) => ways.settings(section ? String(section) : undefined),
  accounts: (_params, ways) => (ways.amazing ? ways.accounts() : ways.connectApps()),
  // The person's homes: amazing mode's are in Mercbot's pocket, in his menu; Classic's on Your account.
  homes: (_params, ways) => (ways.amazing ? ways.menu() : ways.account()),
  apps: (_params, ways) => ways.appsHome(),
  "page:share": (params, ways) => pagePanel(params, "share", ways),
  "page:versions": (params, ways) => pagePanel(params, "versions", ways),
  // Find: amazing mode's Find card, Classic's Find anything, each searching for the words asked.
  find: ({ query = "" }, ways) => (ways.amazing ? ways.findCard(String(query)) : ways.search(String(query))),
  // The setup cards (Pick apps, Pick your crew; plan item 13) in amazing mode; Classic's nearest is BotApp Center.
  setup: (_params, ways) => (ways.amazing ? ways.setup() : ways.appsHome())
};

function pagePanel(params, panel, ways) {
  const page = pageOf(params);
  pagePanelAsked.value = { ...page, panel };
  return ways.showPage(page);
}

/**
 * Opens what a line's chip or a nudge names; false for a target this page doesn't know (a newer server's), else what
 * its opening answered (a promise for one that goes to another chat first).
 * @param {OpenAsked} open
 * @param {OpenWays} ways
 */
export function openTarget(open, ways) {
  const opener = Object.hasOwn(OPENERS, open?.target) ? OPENERS[open.target] : null;
  if (!opener) return false;
  return opener(open.params || {}, ways) ?? true;
}

/**
 * The words for where Mercbot goes ("Going to <these>…"): his line's own once the page has it ("Went to …"), else
 * the place's name as the page knows it (`names`), as his line says it.
 * @param {OpenAsked} open
 * @param {{ chatTitle?: (chatId: string) => string, botName?: (botId: string) => string, personName?: (userId: string) => string,
 *   homeName?: (slug: string) => string }} names
 * @param {string} [line] the text of his line, when the page has it
 */
export function moveWords(open, names, line = "") {
  const said = /^Went to (.+)$/u.exec(line);
  if (said) return said[1];
  const params = open.params || {};
  const quoted = (name, otherwise) => (name ? `“${name}”` : otherwise);
  const named = (read, id) => (read ? read(String(id)) : "");
  if (open.target === "chat") return quoted(named(names.chatTitle, params.chatId), "the room");
  if (open.target === "den") return `your chat with ${named(names.botName, params.botId) || "the bot"}`;
  if (open.target === "quiet") return `your quiet corner with ${named(names.personName, params.userId) || "them"}`;
  if (open.target === "page") return `the page ${String(params.path || "").split("/").pop()}`;
  if (open.target === "home") return `the home ${quoted(named(names.homeName, params.slug), "")}`.trim();
  return "the app";
}

/**
 * A nudge heard on this page (the home's checked already, useChatEvents.js): what it did. "announced" for a place
 * (Mercbot's move, announced first with its Stay here), "opened" for a card, "" when the page leaves it as the line's
 * chip: Classic, another chat open, something typed or the composer in focus, or a line the person presses (Go in).
 * @param {{ chatId: string, open: OpenAsked, line?: string }} news
 * @param {{ amazing: boolean, currentChatId: () => string, typing: () => boolean, open: (open: OpenAsked) => unknown,
 *   announce: (place: string, go: () => unknown) => unknown, words: (open: OpenAsked, line?: string) => string }} page
 */
export function actOnNudge(news, page) {
  const { open } = news || {};
  if (!page.amazing || !open?.target || open.label || !Object.hasOwn(OPENERS, open.target)) return "";
  if (String(news.chatId) !== page.currentChatId() || page.typing()) return "";
  if (!PLACE_TARGETS.includes(open.target)) {
    page.open(open);
    return "opened";
  }
  page.announce(page.words(open, news.line), () => page.open(open));
  return "announced";
}

/** The Open chip's line: its `open` for the person it was posted for (`forUserId`), else null. */
export function openChipOf(message, me) {
  const { open, forUserId } = message?.body || {};
  return open?.target && forUserId != null && String(forUserId) === String(me) ? open : null;
}

/**
 * What the shell gives the Open chips (MercbotOpenChip.vue): `open` opens what a chip names. A page without the shell
 * (a test, a lone timeline) opens nothing.
 * @typedef {{ open: (open: OpenAsked) => unknown }} OpenTargetHost
 */
export const OPEN_TARGET_KEY = Symbol("mercbot.open-target");
/** @type {OpenTargetHost} */
export const NO_OPEN_TARGET = Object.freeze({ open: () => false });
