import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";

/**
 * The bots a person made, the bots of a few homes and the chats a person is in, in every home the call's options reach
 * (a system context's), with their homes. A bot's or chat's home is its ownership field, which the handles' own reads
 * keep hidden, so these are reports on the bots' and chats' tables.
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} resources the records feature's handles
 */
export function createMakerRepository({ bots, conversations, chatPeople }) {
  const bot = (field) => bots.column(field, "b");
  const chat = (field) => conversations.column(field, "c");
  const iso = (value) => (value instanceof Date ? value.toISOString() : new Date(value).toISOString());

  /**
   * @param {string} userId
   * @param {number} limit
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   */
  // Knex: report - the bots a person made, newest first, with their homes (ix_bots_made_by)
  async function botsMadeBy(userId, limit, options) {
    const { query } = await bots.scopedQuery({ alias: "b" }, passedOn(options));
    const rows = await query
      .where(bot("madeBy"), String(userId))
      .orderBy([{ column: bot("createdAt"), order: "desc" }, { column: bot("id"), order: "desc" }])
      .select({ id: bot("id"), name: bot("name"), workspaceId: bot("workspaceId"), createdAt: bot("createdAt") })
      .limit(limit);
    return rows.map((row) => ({ ...row, id: String(row.id), workspaceId: String(row.workspaceId) }));
  }

  /**
   * The bots of the homes named, whoever made them, newest first, at most `limit`: their names, homes, when each was
   * made and whether it is archived (D-108).
   * @param {ReadonlyArray<string>} workspaceIds
   * @param {number} limit
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   * @returns {Promise<Array<{ id: string, name: string, workspaceId: string, createdAt: string, archived: boolean }>>}
   */
  // Knex: report - the bots of a few homes, newest first (bots_id_workspace_unique, the ownership's workspace index)
  async function botsInHomes(workspaceIds, limit, options) {
    const homes = [...new Set(workspaceIds.map(String))];
    if (!homes.length) return [];
    const { query } = await bots.scopedQuery({ alias: "b" }, passedOn(options));
    const rows = await query
      .whereRaw("?? = any(?::bigint[])", [bot("workspaceId"), homes])
      .orderBy([{ column: bot("createdAt"), order: "desc" }, { column: bot("id"), order: "desc" }])
      .select({ id: bot("id"), name: bot("name"), workspaceId: bot("workspaceId"), createdAt: bot("createdAt"), archivedAt: bot("archivedAt") })
      .limit(limit);
    return rows.map((row) => ({
      id: String(row.id),
      name: row.name,
      workspaceId: String(row.workspaceId),
      createdAt: iso(row.createdAt),
      archived: row.archivedAt != null
    }));
  }

  /**
   * The chats a person is in, in the homes named, the latest activity first, at most `limit`: only which chat, its
   * kind, where and when, never a title or a message.
   * @param {string} userId
   * @param {ReadonlyArray<string>} workspaceIds
   * @param {number} limit
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   * @returns {Promise<Array<{ id: string, kind: string, workspaceId: string, createdAt: string, lastActivityAt: string }>>}
   */
  // Knex: report - a person's chats in a few homes, latest activity first (ix_chat_people_person)
  async function chatsOf(userId, workspaceIds, limit, options) {
    const homes = [...new Set(workspaceIds.map(String))];
    if (!homes.length) return [];
    const theirs = await chatPeople.joinSource({ alias: "p" }, passedOn(options));
    const { query } = await conversations.scopedQuery({ alias: "c" }, passedOn(options));
    const rows = await query
      .whereRaw("?? = any(?::bigint[])", [chat("workspaceId"), homes])
      .whereExists(theirs.query.select(1).whereColumn(theirs.column("conversationId"), chat("id")).where(theirs.column("userId"), String(userId)))
      .orderBy([{ column: chat("lastActivityAt"), order: "desc" }, { column: chat("id"), order: "desc" }])
      .select({
        id: chat("id"),
        kind: chat("kind"),
        workspaceId: chat("workspaceId"),
        createdAt: chat("createdAt"),
        lastActivityAt: chat("lastActivityAt")
      })
      .limit(limit);
    return rows.map((row) => ({
      id: String(row.id),
      kind: row.kind,
      workspaceId: String(row.workspaceId),
      createdAt: iso(row.createdAt),
      lastActivityAt: iso(row.lastActivityAt)
    }));
  }

  /**
   * Whether a person has met a main bot in a home other than `homeId`: their welcome chat there (their direct chat with
   * its main bot) has begun, its greeting written, whether or not they answered its naming card (D-241), or was a greeting
   * all along. A new home's welcome is then the short one (D-238).
   * @param {string} userId
   * @param {string} homeId
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   * @returns {Promise<boolean>}
   */
  // Knex: report - one of a person's direct chats with a main bot in another home (ux_conversations_direct)
  async function metMainBotElsewhere(userId, homeId, options) {
    const mains = await bots.joinSource({ alias: "m" }, passedOn(options));
    const { query } = await conversations.scopedQuery({ alias: "c" }, passedOn(options));
    const row = await query
      .where(chat("directUserId"), String(userId))
      .whereNot(chat("workspaceId"), String(homeId))
      .where((step) => step.whereNull(chat("onboardingStep")).orWhereNot(chat("onboardingStep"), "start"))
      .whereExists(mains.query.select(1).whereColumn(mains.column("id"), chat("directBotId")).where(mains.column("isMain"), true))
      .first({ id: chat("id") });
    return Boolean(row);
  }

  /**
   * Whether a person's welcome is over, in any home the call's options reach: their welcome chat there (their direct
   * chat with its main bot) has said all its script says, its step null (ended, or a greeting all along) or only the
   * Gmail nudge left (`await-nudge`). The apps tour waits for it (D-278).
   * @param {string} userId
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   * @returns {Promise<boolean>}
   */
  // Knex: report - one of a person's direct chats with a main bot, its welcome over, in any home (ux_conversations_direct)
  async function welcomeOver(userId, options) {
    const mains = await bots.joinSource({ alias: "m" }, passedOn(options));
    const { query } = await conversations.scopedQuery({ alias: "c" }, passedOn(options));
    const row = await query
      .where(chat("directUserId"), String(userId))
      .where((step) => step.whereNull(chat("onboardingStep")).orWhere(chat("onboardingStep"), "await-nudge"))
      .whereExists(mains.query.select(1).whereColumn(mains.column("id"), chat("directBotId")).where(mains.column("isMain"), true))
      .first({ id: chat("id") });
    return Boolean(row);
  }

  return Object.freeze({
    botsMadeBy,
    botsInHomes,
    chatsOf,
    metMainBotElsewhere,
    welcomeOver
  });
}
