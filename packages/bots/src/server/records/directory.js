import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";
import { leaderIn } from "./leader.js";
import { idOrNull, isId } from "./recordRows.js";

// The bots' read-only directory for the features that need a bot, a chat or a bot in a chat but not the rest of the
// bots (apps, computer, files, account, integrations). Every method reads through the bots' handles in the caller's
// `options`, so ownership keeps it in the call's home and the row policies (rowPolicies.js) decide which chats and
// bots in chats the caller reads. Records are { id, ...fields } with string ids.

/** @typedef {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} CallOptions */
/**
 * A bot as the directory answers it; `archivedAt` is when it was archived (D-108), null while it isn't; `madeBy` who
 * made it, null once their account went; `libraryTemplate` the library template it's on (D-296), or null.
 * @typedef {{ id: string, name: string, color: string, shape: string, madeBy: string | null, archivedAt: string | null,
 *   libraryTemplate: string | null }} DirectoryBot
 */
/**
 * Where a bot works in a chat (D-112): one bot in one chat. `chatKind` says who can open the chat.
 * @typedef {{ chatBotId: string, chatId: string, chatKind: "public" | "private", botId: string, botName: string, workspaceId: string }} SeatPlace
 */
/**
 * Where a chat's computer is (D-197): its chat, its leader the only bot using it. `computerId` is the chat's id;
 * `chatKind` says who can open the chat, so who may use the computer and what's signed in on it.
 * @typedef {{ computerId: string, chatId: string, chatKind: "public" | "private", archived: boolean, workspaceId: string }} ComputerPlace
 */

const BOT_FIELDS = Object.freeze(["name", "color", "shape", "madeBy", "archivedAt", "libraryTemplate"]);

/**
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} resources
 */
export function createBotDirectory(resources) {
  const { bots, conversations, chatBots, homeTemplates } = resources;
  /** @returns {DirectoryBot | null} */
  function asBot(record) {
    if (!record) return null;
    return {
      id: String(record.id),
      name: record.name,
      color: record.color,
      shape: record.shape,
      madeBy: idOrNull(record.madeBy),
      archivedAt: record.archivedAt ?? null,
      libraryTemplate: record.libraryTemplate ?? null
    };
  }

  /**
   * The home's bots in id order, each saying whether it's archived (D-108): an app still names an archived bot, which
   * its turns never offer to ask.
   */
  async function listHomeBots(options) {
    const records = await bots.queryAll({ sort: ["id"], fields: ["name", "archivedAt"] }, passedOn(options));
    return records.map((record) => ({ id: String(record.id), name: record.name, archived: Boolean(record.archivedAt) }));
  }

  /**
   * The home's bots in use (none archived, D-108) in id order, with what says each one's job (D-299): the library
   * template it points at, its home template's description, and its additions; and which is the home's main bot. Two
   * reads whatever the home's bots: its bots, then the description of every home template they point at (none when none
   * does).
   * @param {CallOptions} options
   * @returns {Promise<Array<{ id: string, name: string, libraryTemplate: string | null, homeTemplate: { description: string } | null,
   *   additions: string, main: boolean }>>}
   */
  async function homeBotJobs(options) {
    const fields = ["name", "libraryTemplate", "homeTemplateId", "additions", "isMain"];
    const records = await bots.queryAll({ filters: { archived: false }, sort: ["id"], fields }, passedOn(options));
    const wanted = [...new Set(records.filter((record) => record.homeTemplateId != null).map((record) => String(record.homeTemplateId)))];
    const templates = wanted.length
      ? await homeTemplates.queryAll({ filters: { id: wanted }, fields: ["description"] }, passedOn(options))
      : [];
    const described = new Map(templates.map((template) => [String(template.id), { description: template.description }]));
    return records.map((record) => ({
      id: String(record.id),
      name: record.name,
      libraryTemplate: record.libraryTemplate ?? null,
      homeTemplate: record.homeTemplateId == null ? null : described.get(String(record.homeTemplateId)) ?? null,
      additions: record.additions || "",
      main: Boolean(record.isMain)
    }));
  }

  /**
   * The names of the home's bots among `ids` (null ones skipped), archived ones too, by id: one read of those bots
   * alone, however many the home has, none for no ids. What names the bots a history, the common knowledge or a memory's
   * direct chats mention.
   * @param {Array<string | null | undefined>} ids
   * @param {CallOptions} options
   * @returns {Promise<Map<string, string>>}
   */
  async function botNames(ids, options) {
    const wanted = [...new Set(ids.filter((id) => id != null).map(String))].filter(isId);
    if (!wanted.length) return new Map();
    const records = await bots.queryAll({ filters: { id: wanted }, fields: ["name"] }, passedOn(options));
    return new Map(records.map((record) => [String(record.id), record.name]));
  }

  /**
   * The home's bots in id order, with how they look, whether they're archived and which is the home's main bot: the
   * home's Files page and its places. With `live`, those in use alone (none archived, D-108), filtered in the read: an
   * app's script's `ai.bots()`.
   * @param {CallOptions} options
   * @param {{ live?: boolean }} [which]
   */
  async function homeBotFaces(options, { live = false } = {}) {
    const query = { ...(live ? { filters: { archived: false } } : {}), sort: ["id"], fields: ["name", "color", "shape", "archivedAt", "isMain"] };
    const records = await bots.queryAll(query, passedOn(options));
    return records.map((record) => ({
      id: String(record.id),
      name: record.name,
      color: record.color,
      shape: record.shape,
      archived: Boolean(record.archivedAt),
      main: Boolean(record.isMain)
    }));
  }

  /**
   * The home's main bot while it's in use (not archived, D-108), or null: one read of that bot alone, however many the
   * home has. What an app's notice is sent through (appMessages.js), and an app's bot when it has none of its own in use
   * (the apps' appBotOf).
   * @param {CallOptions} options
   * @returns {Promise<DirectoryBot | null>}
   */
  async function liveMainBot(options) {
    const [record] = await bots.queryAll({ filters: { isMain: true, archived: false }, fields: [...BOT_FIELDS] }, passedOn(options));
    return asBot(record ?? null);
  }

  /**
   * The chats the caller can open, newest made first, `size` of them at most, in one read whatever their history: their
   * own, hidden and archived ones too, and the home's public rooms they aren't in, as the row policies decide; with `q`,
   * only those named so (CHAT_SEARCH `named`: a room's title, a direct chat's bot or person; `exactly`, the whole name,
   * `namedExactly`, and with `me`, a chat between two people by the other's name only, as `me` sees it,
   * `namedExactlyBy`); with `id`, that chat alone, when the caller can open it. `more` says there are
   * others past them. The file browser's places and Copy to…, and a transfer card's room (the files package's
   * fileTransfer.js).
   * @param {CallOptions} options
   * @param {{ q?: string, exactly?: boolean, me?: string, size?: number, id?: string }} [which]
   * @returns {Promise<{ chats: Array<{ id: string, kind: string, title: string | null, directBotId: string | null,
   *   directUserId: string | null, directPersonId: string | null, archivedAt: string | null }>, more: boolean }>}
   */
  async function openableChats(options, { q = "", exactly = false, me = "", size = 30, id = "" } = {}) {
    // An id from an address no chat can have (0, past bigint) names none.
    if (id && !isId(id)) return { more: false, chats: [] };
    const fields = ["kind", "title", "directBotId", "directUserId", "directPersonId", "archivedAt"];
    const name = String(q).trim();
    const byName = exactly && me ? { namedExactlyBy: `${me}:${name}` } : { [exactly ? "namedExactly" : "named"]: name };
    const filters = id ? { id: [String(id)] } : name ? byName : {};
    const { records, page } = await conversations.query({ filters, sort: ["-id"], fields, page: { size } }, passedOn(options));
    return {
      more: Boolean(page?.hasMore),
      chats: records.map((record) => ({
        id: String(record.id),
        kind: record.kind,
        title: record.title ?? null,
        directBotId: idOrNull(record.directBotId),
        directUserId: idOrNull(record.directUserId),
        directPersonId: idOrNull(record.directPersonId),
        archivedAt: record.archivedAt ?? null
      }))
    };
  }

  /** One bot of the home, or null. @param {string} botId @param {CallOptions} options */
  async function findBot(botId, options) {
    if (!isId(botId)) return null;
    return asBot(await bots.get(String(botId), { fields: [...BOT_FIELDS] }, { ...passedOn(options), missing: "skip" }));
  }

  /**
   * The home's bot with this name, in any case, other than `except`, or null (a bot asks another by name). One row: the
   * store skips `except`.
   * @param {string} name
   * @param {CallOptions} options
   * @param {{ except?: string | null }} [skip]
   */
  async function botNamed(name, options, { except = null } = {}) {
    const { records } = await bots.query({
      filters: { nameInAnyCase: String(name).trim(), ...(except ? { notId: String(except) } : {}) },
      sort: ["id"],
      fields: [...BOT_FIELDS],
      page: { size: 1 }
    }, passedOn(options));
    return asBot(records[0] ?? null);
  }

  /**
   * The bot's maker, home and name, for recording what its work uses (account usage.js): it names the hidden
   * workspaceId, in the caller's system context. The maker is null once their account went.
   */
  async function botMaker(botId, options) {
    const bot = await bots.get(String(botId), { fields: ["madeBy", "workspaceId", "name"] }, { ...passedOn(options), missing: "skip" });
    return bot ? { madeBy: idOrNull(bot.madeBy), workspaceId: String(bot.workspaceId), name: String(bot.name || "") } : null;
  }

  /** A bot in a chat the caller may read, by the bot and the chat, or null. */
  async function chatBotOf(botId, chatId, options) {
    if (![botId, chatId].every(isId)) return null;
    const { records: [found] } = await chatBots.query(
      { filters: { botId: String(botId), conversationId: String(chatId) }, fields: ["botId", "conversationId"], page: { size: 1 } },
      passedOn(options)
    );
    return found ? { id: String(found.id), botId: String(found.botId), chatId: String(found.conversationId) } : null;
  }

  /**
   * A bot's seat in its chat as its work there is placed (D-112): `{ chatBotId, chatId, chatKind, botId, botName,
   * workspaceId }`, or null when the caller may not read that chat. Its home is the hidden workspaceId, read in the
   * caller's context.
   * @param {string} chatBotId
   * @param {CallOptions} options
   * @returns {Promise<SeatPlace | null>}
   */
  async function seatPlaceOf(chatBotId, options) {
    if (!isId(chatBotId)) return null;
    const seat = await chatBots.get(String(chatBotId), { fields: ["botId", "conversationId", "workspaceId"] }, { ...passedOn(options), missing: "skip" });
    if (!seat) return null;
    const [bot, chat] = await Promise.all([
      bots.get(String(seat.botId), { fields: ["name"] }, { ...passedOn(options), missing: "skip" }),
      conversations.get(String(seat.conversationId), { fields: ["kind"] }, { ...passedOn(options), missing: "skip" })
    ]);
    if (!bot || !chat) return null;
    return {
      chatBotId: String(seat.id),
      chatId: String(seat.conversationId),
      chatKind: chat.kind,
      botId: String(seat.botId),
      botName: bot.name,
      workspaceId: String(seat.workspaceId)
    };
  }

  /**
   * A chat's computer's place (D-197): `{ computerId, chatId, chatKind, archived, workspaceId }`, its id the chat's, or
   * null when the caller may not read the chat. Its home is the hidden workspaceId, read in the caller's context.
   * @param {string} chatId
   * @param {CallOptions} options
   * @returns {Promise<ComputerPlace | null>}
   */
  async function computerOf(chatId, options) {
    if (!isId(chatId)) return null;
    const fields = ["kind", "archivedAt", "workspaceId"];
    const chat = await conversations.get(String(chatId), { fields }, { ...passedOn(options), missing: "skip" });
    if (!chat) return null;
    const id = String(chat.id);
    return { computerId: id, chatId: id, chatKind: chat.kind, archived: Boolean(chat.archivedAt), workspaceId: String(chat.workspaceId) };
  }

  /**
   * The chat's leader (leader.js): `{ chatBotId, botId, botName }`, or null for a chat with no bot that isn't archived
   * or one the caller may not read. Three reads: the chat, its bots in its order, and their names.
   * @param {string} chatId
   * @param {CallOptions} options
   */
  async function leaderOf(chatId, options) {
    if (!isId(chatId)) return null;
    const chat = await conversations.get(String(chatId), { fields: ["leadChatBotId"] }, { ...passedOn(options), missing: "skip" });
    if (!chat) return null;
    const seats = await chatBots.queryAll({ filters: { conversationId: String(chatId) }, sort: ["position", "id"], fields: ["botId"] }, passedOn(options));
    if (!seats.length) return null;
    const ids = [...new Set(seats.map((seat) => String(seat.botId)))];
    const found = new Map((await bots.queryAll({ filters: { id: ids }, fields: ["name", "archivedAt"] }, passedOn(options))).map((bot) => [String(bot.id), bot]));
    const inOrder = seats.filter((seat) => found.has(String(seat.botId))).map((seat) => {
      const bot = found.get(String(seat.botId));
      return { chat_bot_id: String(seat.id), bot_id: String(seat.botId), name: bot.name, archived_at: bot.archivedAt ?? null };
    });
    return leaderIn(inOrder, chat.leadChatBotId);
  }

  /** Which of the chats still exist, read in the caller's context (the computers' sweep). */
  async function liveChatIds(ids, options) {
    if (!ids.length) return new Set();
    const records = await conversations.queryAll({ filters: { id: ids.map(String) }, fields: ["kind"] }, passedOn(options));
    return new Set(records.map((record) => String(record.id)));
  }

  /**
   * The bots in one chat the caller may read, in their order: { id (the chat_bots id), botId, readsFrom (its seat's
   * start) }, and with `withHome` the chat's home too (`workspaceId`, a hidden field: one more read).
   */
  async function botsInChat(chatId, options, { withHome = false } = {}) {
    const fields = ["botId", "readsFromMessageId", ...(withHome ? ["workspaceId"] : [])];
    const records = await chatBots.queryAll({ filters: { conversationId: String(chatId) }, sort: ["position", "id"], fields }, passedOn(options));
    return records.map((record) => ({
      id: String(record.id),
      botId: String(record.botId),
      readsFrom: idOrNull(record.readsFromMessageId),
      ...(withHome ? { workspaceId: String(record.workspaceId) } : {})
    }));
  }

  /**
   * The chat_bots rows of these ids the caller may read, in id order, in one read: each seat's bot and chat. Ids that
   * aren't seats, or are seats in chats the caller can't open, are left out.
   * @param {string[]} chatBotIds
   * @param {CallOptions} options
   * @returns {Promise<Array<{ id: string, botId: string, chatId: string }>>}
   */
  async function seats(chatBotIds, options) {
    const wanted = [...new Set((chatBotIds ?? []).map(String))].filter(isId);
    if (!wanted.length) return [];
    const records = await chatBots.queryAll({ filters: { id: wanted }, sort: ["id"], fields: ["botId", "conversationId"] }, passedOn(options));
    return records.map((record) => ({ id: String(record.id), botId: String(record.botId), chatId: String(record.conversationId) }));
  }

  /**
   * Holds a seat (a chat_bots row the caller may read) until the caller's transaction ends, so what is unique among its
   * own rows, such as an apps watch's name, is looked for and taken by one save at a time. False when it isn't one.
   * @param {string} chatBotId
   * @param {CallOptions} options the caller's transaction's
   * @returns {Promise<boolean>}
   */
  async function lockSeat(chatBotId, options) {
    if (!isId(String(chatBotId ?? ""))) return false;
    const [held] = await chatBots.lockMany([String(chatBotId)], { ...passedOn(options), missing: "skip", fields: ["botId"] });
    return Boolean(held);
  }

  /**
   * A bot's seats in the chats the caller may read, in id order, in one read: what its routines and watches are listed
   * by.
   * @param {string} botId
   * @param {CallOptions} options
   * @returns {Promise<Array<{ id: string, chatId: string }>>}
   */
  async function seatsOfBot(botId, options) {
    if (!isId(botId)) return [];
    const records = await chatBots.queryAll({ filters: { botId: String(botId) }, sort: ["id"], fields: ["conversationId"] }, passedOn(options));
    return records.map((record) => ({ id: String(record.id), chatId: String(record.conversationId) }));
  }

  return Object.freeze({
    seats,
    lockSeat,
    seatsOfBot,
    listHomeBots,
    homeBotJobs,
    botNames,
    homeBotFaces,
    liveMainBot,
    openableChats,
    findBot,
    botNamed,
    botMaker,
    chatBotOf,
    seatPlaceOf,
    computerOf,
    leaderOf,
    liveChatIds,
    botsInChat
  });
}
