import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";
import { createCallerReaders } from "./recordRows.js";

// A page of the chats a bot's or person's card lists under "Show hidden and archived".
const SHARED_PAGE = 20;
// A person's own place in a chat, as its chat_people row names it (chatRepository.js's chat list reads it too): since
// when someone mentioned them there unread too (D-114), which only a message sets and only reading clears.
export const PLACE = Object.freeze(["readUpTo", "unread", "mentionedAt", "pinPosition", "sectionId", "hidden", "muted"]);

/**
 * The caller's hidden and archived chats that a bot or another person is in too: what a card adds under "Show hidden
 * and archived", a page at a time, narrowed in one statement however many chats the caller has tucked away; and the
 * chats no one else is in, whose computers are the caller's alone.
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} resources the records feature's handles
 */
export function createSharedChatRepository({ conversations, chatPeople, chatBots }) {
  const { personOf, asRow } = createCallerReaders();
  const chat = (field) => conversations.column(field, "c");

  /**
   * A page of the caller's chats they've hidden (their place's `hidden`) or that are archived, with the bot
   * (`botId`, a seat of it) or the person (`userId`, a place of theirs) in them, newest chat first, an order no chat
   * moves in while the pages are read (`after`: the page before's `next`, null after the last), each with the caller's
   * place (`place`). The row policies keep it to chats the caller can open. One read of the page's ids, one of its
   * chats and one of the caller's places in them.
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   * @param {{ botId?: string | null, userId?: string | null, after?: string | null }} shared
   * @returns {Promise<{ chats: object[], next: string | null }>}
   */
  // Knex: report - the caller's hidden or archived chats a bot or person shares, newest first (ix_chat_people_person)
  async function tuckedAwayWith(options, { botId = null, userId = null, after = null }) {
    const me = String(personOf(options));
    const mine = await chatPeople.joinSource({ alias: "p" }, passedOn(options));
    const theirs = botId
      ? await chatBots.joinSource({ alias: "s" }, passedOn(options))
      : await chatPeople.joinSource({ alias: "o" }, passedOn(options));
    const { query } = await conversations.scopedQuery({ alias: "c" }, passedOn(options));
    query
      .whereExists(mine.query.select(1)
        .whereColumn(mine.column("conversationId"), chat("id"))
        .where(mine.column("userId"), me)
        .where((tucked) => tucked.where(mine.column("hidden"), true).orWhereNotNull(chat("archivedAt"))))
      .whereExists(theirs.query.select(1)
        .whereColumn(theirs.column("conversationId"), chat("id"))
        .where(theirs.column(botId ? "botId" : "userId"), String(botId ?? userId)));
    if (after) query.where(chat("id"), "<", String(after));
    // One more than a page: whether there is a page after it.
    const found = await query.orderBy(chat("id"), "desc").select({ id: chat("id") }).limit(SHARED_PAGE + 1);
    const more = found.length > SHARED_PAGE;
    if (more) found.pop();
    if (!found.length) return { chats: [], next: null };
    const ids = found.map((row) => String(row.id));
    const [records, places] = await Promise.all([
      conversations.queryAll({ filters: { id: ids }, sort: ["-id"] }, passedOn(options)),
      chatPeople.queryAll({ filters: { conversationIds: ids, userId: me }, fields: ["conversationId", ...PLACE] }, passedOn(options))
    ]);
    const placeOf = new Map(places.map((place) => [String(place.conversationId), place]));
    const chats = records.map((record) => ({
      ...asRow(record, options),
      place: Object.fromEntries(PLACE.map((field) => [field, placeOf.get(String(record.id))?.[field] ?? null]))
    }));
    return { chats, next: more ? ids.at(-1) : null };
  }

  /**
   * The caller's chats no other person is in (bots don't count), archived ones left out: the chats whose computers
   * Settings → Reset starts fresh (D14), every one of them, in one read however many chats the caller has. The row
   * policies keep it to chats the caller can open, and the people it compares to those they can see there.
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   * @returns {Promise<string[]>} their ids, oldest chat first
   */
  // Knex: subquery - the caller's unarchived chats with no other person in them (ix_chat_people_person)
  async function aloneIn(options) {
    const me = String(personOf(options));
    const mine = await chatPeople.joinSource({ alias: "p" }, passedOn(options));
    const others = await chatPeople.joinSource({ alias: "o" }, passedOn(options));
    const { query } = await conversations.scopedQuery({ alias: "c" }, passedOn(options));
    const found = await query
      .whereNull(chat("archivedAt"))
      .whereExists(mine.query.select(1).whereColumn(mine.column("conversationId"), chat("id")).where(mine.column("userId"), me))
      .whereNotExists(others.query.select(1).whereColumn(others.column("conversationId"), chat("id")).whereNot(others.column("userId"), me))
      .orderBy(chat("id"))
      .select({ id: chat("id") });
    return found.map((row) => String(row.id));
  }

  /**
   * How many archived chats the caller is in, counted in the query: what the chat list's Archived chats says.
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   */
  async function archivedCount(options) {
    const [{ count = 0 } = {}] = await chatPeople.aggregate(
      { filters: { userId: String(personOf(options)), inArchived: true }, measures: { count: { count: "*" } } },
      passedOn(options)
    );
    return Number(count);
  }

  /** Who is in one chat now, by user id in the order they joined, without their names: whom its news reaches (one read). */
  async function peopleIds(chatId, options) {
    const records = await chatPeople.queryAll({ filters: { conversationIds: [String(chatId)] }, sort: ["id"], fields: ["userId"] }, passedOn(options));
    return records.map((record) => String(record.userId));
  }

  return Object.freeze({
    tuckedAwayWith,
    aloneIn,
    archivedCount,
    peopleIds
  });
}
