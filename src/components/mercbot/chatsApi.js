import { httpClient as client } from "./httpClient.js";
import { currentLanguage, currentTimeZone, shellPreferences } from "./shellPreferences.js";
import { homeRoutes } from "./homeApi.js";

// Client for the chat routes (D-112, packages/bots registerRoutes.js): the person's chat list, one chat, New room, its
// members, the person's own place in each, and everything said in a chat.
const { request, post, patch, remove } = homeRoutes(client);
// Every id in an address is one part of it (encodeURIComponent), so one holding "/", "..", "?" or "#" reaches no other route.
const chat = (chatId, path = "") => `/chats/${encodeURIComponent(chatId)}${path}`;

/** Resolves after `ms` milliseconds: the retry pauses here, and the client's paced steps. */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A server can disappear mid-request when machines are replaced (D-19). Requests that are safe to repeat are retried a
// few times with growing pauses, about 15 seconds in all, when nothing answered (status 0) or a gateway did (502, 503,
// 504).
async function retrying(work) {
  for (const delay of [1000, 2000, 4000, 8000]) {
    try {
      return await work();
    } catch (error) {
      if (!(error?.status === 0 || (error?.status >= 502 && error?.status <= 504))) throw error;
      await sleep(delay);
    }
  }
  return work();
}

/** The person's time zone and language, as set in Settings or from the browser, which every reply is given. */
const where = () => ({ timeZone: currentTimeZone(), language: currentLanguage() });

export const chatsApi = {
  // The person's chats in use ({ chats, sections, archivedCount }), with when its read began (`startedAt`, for the
  // store's mergeChats); `hidden` lists hidden ones too. Archived chats are left out and counted (`archivedCount`), read
  // when shown (archived). `ids` (at most 100) asks for those of these chats alone. The server answers a page at a time;
  // every page is read.
  list: async ({ hidden = false, ids = null } = {}) => {
    const startedAt = performance.now();
    const chats = [];
    let page = { next: null };
    let archivedCount = 0;
    do {
      const query = new URLSearchParams({
        ...(hidden ? { hidden: "1" } : {}),
        ...(ids ? { ids: ids.join(",") } : {}),
        ...(page.next ? { after: page.next } : {})
      }).toString();
      page = await request(`/chats${query ? `?${query}` : ""}`);
      archivedCount = page.archivedCount ?? archivedCount;
      chats.push(...page.chats);
    } while (page.next);
    return { chats, sections: page.sections, archivedCount, startedAt };
  },
  // A page of the person's archived chats, newest first, 100 at a time: { chats, next }, `after` the page before's
  // `next`; the first page also says how many there are (`archivedCount`). `q` finds those whose title has its letters
  // in order (as the search palette matches), `ids` those of these chats that are archived.
  archived: ({ after = null, q = "", ids = null } = {}) => request(`/chats?${new URLSearchParams({
    archived: "only",
    ...(after ? { after: String(after) } : {}),
    ...(q ? { q } : {}),
    ...(ids ? { ids: ids.join(",") } : {})
  })}`),
  // One chat the person can open: { chat }.
  get: (chatId) => request(chat(chatId)),
  // New room's Create: { kind: "public" | "private", title, people: userIds, bots: botIds } → { chat }; a room needs its
  // title (400 bots_chat_needs_title).
  create: (choice) => post("/chats", choice),
  // The home's public rooms the person isn't in, which the sidebar lists faded: { chats }. The server answers a page at
  // a time, newest first; every page is read.
  publicRooms: async () => {
    const chats = [];
    let page = { next: null };
    do {
      page = await request(`/chats/public${page.next ? `?${new URLSearchParams({ after: page.next })}` : ""}`);
      chats.push(...page.chats);
    } while (page.next);
    return { chats };
  },
  // A card's "Show hidden and archived": a page of the person's hidden and archived chats one bot (`withBot`) or one
  // person (`withPerson`) is in too, newest chat first, 20 at a time: { chats, next }, `after` the page before's `next`.
  sharedTuckedAway: ({ withBot = null, withPerson = null, after = null }) => request(`/chats/shared?${new URLSearchParams({
    ...(withBot ? { withBot: String(withBot) } : {}),
    ...(withPerson ? { withPerson: String(withPerson) } : {}),
    ...(after ? { after: String(after) } : {})
  })}`),
  // Continue with others (D-114): the hand-over note the direct chat's bot writes for a new chat, { note }; nothing kept.
  handOverNote: (chatId) => post(chat(chatId, "/hand-over-note")),
  // A bot's [Message]: the person's direct chat with it, made on first use: { chat }.
  direct: (botId) => post(`/bots/${encodeURIComponent(botId)}/direct`),
  // Create an app when the home's Builder is its main bot: the person's Making apps chat with it, made on first use: { chat }.
  makingApps: (botId) => post(`/bots/${encodeURIComponent(botId)}/making-apps`),
  // A person's [Message] and their row in People: the private chat of just the two of them, made on first use: { chat }.
  personDirect: (userId) => post(`/people/${encodeURIComponent(userId)}/direct`),
  // The people the person blocked in the home (D-227): their list, and blocking or unblocking one, each answering it.
  blocked: () => request("/blocks"),
  block: (userId) => request(`/blocks/${encodeURIComponent(userId)}`, { method: "PUT" }),
  unblock: (userId) => remove(`/blocks/${encodeURIComponent(userId)}`),
  // An app's chat with the Builder (D-41: Ask Builder), public and named after the app, made the first time anyone asks:
  // { chat }. Every home has a Builder (D-169).
  appChat: (appSlug) => post(`/apps/${encodeURIComponent(appSlug)}/chat`),
  // The person's welcome chat, their direct chat with the home's main bot, made once at their first visit (a new home's
  // main bot with it): { chat }.
  // Amazing mode asks for its own welcome (D-322): the main bot getting to know the person.
  welcome: () => post("/chats/welcome", shellPreferences.mode === "amazing" ? { style: "amazing" } : undefined),
  rename: (chatId, title) => patch(chat(chatId), { title }),
  // Whether the chat's bots join in when useful (D-115): its maker's and the home's owners' and admins'.
  setJoinIn: (chatId, botsJoinIn) => patch(chat(chatId), { botsJoinIn }),
  archive: (chatId) => post(chat(chatId, "/archive")),
  unarchive: (chatId) => post(chat(chatId, "/unarchive")),
  remove: (chatId) => remove(chat(chatId)),
  // { chat }, { left: true } out of a private chat, or { deleted: true } when the last person left it.
  leave: (chatId) => post(chat(chatId, "/leave")),
  // A public room joined by the person, as opening a faded one does: { chat }.
  join: (chatId) => post(chat(chatId, "/join")),
  addPerson: (chatId, userId) => post(chat(chatId, "/people"), { userId }),
  // Invite's picks, people and bots at once: { chat }.
  addMembers: (chatId, { people = [], bots = [] }) => post(chat(chatId, "/members"), { people, bots }),
  // What is pinned in a chat ({ items }): every bot's pins there, in one read (a room's notice board).
  pinned: (chatId) => request(chat(chatId, "/pinned")),
  removePerson: (chatId, userId) => remove(chat(chatId, `/people/${encodeURIComponent(userId)}`)),
  addBot: (chatId, botId) => post(chat(chatId, "/bots"), { botId }),
  removeBot: (chatId, botId) => remove(chat(chatId, `/bots/${encodeURIComponent(botId)}`)),
  // The bot that leads the chat (D-197): it uses the chat's computer and runs its routines → { chat }.
  chooseLeader: (chatId, botId) => request(chat(chatId, "/leader"), { method: "PUT", body: { botId } }),
  // The person's own place in a chat: { pinned, sectionId, hidden, muted, unread }, each optional → { chat }.
  changePlace: (chatId, changes) => patch(chat(chatId, "/place"), changes),
  markRead: (chatId, messageId) => post(chat(chatId, "/read"), { messageId }),
  // Mark all seen: the person's waiting chats read at once (up to 200 ids) → { ok }.
  markReadMany: (chatIds) => post("/chats/read", { chatIds }),
  // The person started (true) or stopped (false) typing there: told to the chat's other people (useChatTyping.js).
  typing: (chatId, typing) => post(chat(chatId, "/typing"), { typing }),
  reorderPins: (chatIds) => request("/chat-pins", { method: "PUT", body: { chatIds } }),
  createSection: (name, chatId) => post("/chat-sections", { name, chatId }),
  updateSection: (sectionId, changes) => patch(`/chat-sections/${encodeURIComponent(sectionId)}`, changes),
  moveSection: (sectionId, direction) => post(`/chat-sections/${encodeURIComponent(sectionId)}/move`, { direction }),
  removeSection: (sectionId) => remove(`/chat-sections/${encodeURIComponent(sectionId)}`),

  // What is said in a chat: its newest page and whether older ones are left (`more`); with `since`, an earlier answer's
  // cursor, only what was written or changed after it (D-15), and with `withChat` the chat as `get` answers it, in the
  // same answer (`chat`); with `before`, a message id, the page before it.
  messages: (chatId, { since = null, before = null, withChat = false } = {}) => {
    const query = new URLSearchParams({ ...(since ? { since } : {}), ...(before ? { before } : {}), ...(since && withChat ? { chat: "1" } : {}) }).toString();
    return request(chat(chatId, `/messages${query ? `?${query}` : ""}`));
  },
  // Find in chat before `before`, the oldest message the page has: { count, newest, oldest }.
  find: (chatId, text, before) => request(chat(chatId, `/find?${new URLSearchParams({ q: text, before })}`)),
  // `clientId` makes a repeated send store the message once.
  send: (chatId, message) => retrying(() => post(chat(chatId, "/messages"), message)),
  // The bots' reply to the newest message (who speaks is the server's, R3). `afterMessageId` makes a repeated request
  // return the reply already made instead of a second one; `afterCard` says it follows the person answering a card.
  reply: (chatId, afterMessageId = null, { afterCard = false } = {}) =>
    retrying(() => post(chat(chatId, "/reply"), { ...where(), afterMessageId, afterCard })),
  // Stop on the working line (D-172): the person's bots' work in the chat ends → { stopped }, how many runs it reached.
  stopWork: (chatId) => post(chat(chatId, "/stop")),
  // The person published an app from its draft card here: a chat making an app asks whether they're done (D-324).
  appPublished: (chatId) => post(chat(chatId, "/app-published")),
  react: (chatId, messageId, emoji) => request(chat(chatId, `/messages/${encodeURIComponent(messageId)}/reaction`), { method: "PUT", body: { emoji } }),
  // A GitHub card's answer may name another repository chosen on it (D-128).
  answer: (chatId, messageId, selected, repository = null) =>
    post(chat(chatId, `/choices/${encodeURIComponent(messageId)}`), { selected, ...(repository ? { repository } : {}) }),
  settleHandover: (chatId, messageId, outcome) => post(chat(chatId, `/handover/${encodeURIComponent(messageId)}`), { outcome }),
  settleSecureForm: (chatId, messageId, answer) => post(chat(chatId, `/secure-forms/${encodeURIComponent(messageId)}`), answer),
  // An item added from a Vault card that asked for it (D-263) → { messages, item }.
  settleVaultCard: (chatId, messageId, data) => post(chat(chatId, `/vault-cards/${encodeURIComponent(messageId)}`), { data }),
  // The person started signing in from a connect card: the bot finishes its task once the app is connected.
  connectFromCard: (chatId, messageId) => post(chat(chatId, `/connect-cards/${encodeURIComponent(messageId)}`), where()),
  // Not now on a connect card: it closes for good, and the bot reads that the person said no ({ messages, chat }).
  declineConnectCard: (chatId, messageId) => post(chat(chatId, `/connect-cards/${encodeURIComponent(messageId)}/decline`), {}),
  settleDraft: (chatId, messageId, answer) => post(chat(chatId, `/drafts/${encodeURIComponent(messageId)}`), answer),
  // Discuss (D-115): a card proposed with the question ({ messages }), then each press on it ({ message }). Start, One
  // more round and Wrap up are given where the person is, as replies are.
  discuss: (chatId, question) => post(chat(chatId, "/discussions"), { question }),
  discussion: (chatId, messageId, press, input = {}) =>
    post(chat(chatId, `/discussions/${encodeURIComponent(messageId)}/${encodeURIComponent(press)}`), ["start", "round", "wrap"].includes(press) ? { ...where(), ...input } : {}),
  advance: (chatId, step) => post(chat(chatId, "/onboarding/advance"), { step }),
  chooseName: (chatId, name) => post(chat(chatId, "/onboarding/name"), { name }),
  voiceCall: (chatId, botId, seconds) => post(chat(chatId, `/bots/${encodeURIComponent(botId)}/voice-call`), { seconds }),
  // Teaching a bot a task on the chat's computer (D14, D-197).
  teachStart: (chatId, botId) => post(chat(chatId, `/bots/${encodeURIComponent(botId)}/teach/start`)),
  teachStop: (chatId, botId, discard = false) => post(chat(chatId, `/bots/${encodeURIComponent(botId)}/teach/stop`), { discard }),
  // Routines belong to a bot in a chat: a chat's, and a bot's in the chats the person can open, each { routines }.
  routinesIn: (chatId, botId = null) => request(chat(chatId, botId ? `/routines?bot=${encodeURIComponent(botId)}` : "/routines")),
  routinesOf: (botId) => request(`/bots/${encodeURIComponent(botId)}/routines`),
  switchRoutine: (routineId, enabled) => patch(`/routines/${encodeURIComponent(routineId)}`, { enabled }),
  removeRoutine: (routineId) => remove(`/routines/${encodeURIComponent(routineId)}`)
};

// Delay before each step of the welcome chat (and of a bot's first chat with a person) runs, and the status line shown
// while waiting: only long enough for each line to arrive as a person reads (UX pass: 24 s of them became 11 s); the steps waiting on the person's answer (ask-name, home-for, home-tone) have none (onboarding.js).
export const ONBOARDING_TIMING = {
  start: { delay: 1500, status: "Getting things started" },
  confirm: { delay: 1500, status: "Thinking it over" },
  rename: { delay: 1500, status: "Wrapping up" },
  about: { delay: 1500, status: "Wrapping up" },
  connect: { delay: 2500, status: "Explaining how I work" },
  settle: { delay: 2500, status: "Setting up your apps" },
  "await-nudge": { delay: 180000, status: "" },
  "intro-greet": { delay: 2500, status: "Typing" },
  // Amazing mode's hello (D-322), written by the main bot as the chat opens.
  "amazing-start": { delay: 800, status: "Typing" },
  "intro-ask": { delay: 1500, status: "Typing" },
  // After the home's tone is chosen on its card (purpose "home-tone"), the bot answers in it.
  "tone-set": { delay: 1500, status: "Typing" }
};
