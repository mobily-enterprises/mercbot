import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";
import { createCallerReaders } from "./recordRows.js";
import { idList } from "./searchSchemas.js";

// The room an invitation into the home brings its person into (J10, roomInvites.js): chat_invites, the home's rows (as
// chat_people are), one an invitation (JSKIT's workspace_invites), with the room it was sent from and who sent it. The
// service checks the caller may add people to the room before a row is kept; a row goes once its person joined the room.

/** The filters the repository reads by beyond the table's search fields. */
export const CHAT_INVITE_SEARCH = Object.freeze({ ids: idList("id") });

/**
 * @param {object} dependencies
 * @param {{ chatInvites: import("@jskit-ai/resource-runtime/server/types").ResourceHandle }} dependencies.resources
 * @param {import("@jskit-ai/workspaces-core/server/types").WorkspaceMembershipsRepository} dependencies.memberships
 *   workspaces.memberships, for who joined the home by which invitation
 */
export function createChatInviteRepository({ resources, memberships }) {
  const { chatInvites } = resources;
  const { homeOf, personOf } = createCallerReaders();

  /**
   * Keeps the room an invitation of the caller's brings its person into; an invitation kept for a room already keeps
   * its first room.
   */
  async function remember(chatId, inviteId, options) {
    await chatInvites.createMany([{ conversationId: String(chatId), inviteId: String(inviteId), invitedBy: personOf(options) }], {
      ...passedOn(options),
      onConflict: { keys: ["workspaceId", "inviteId"], action: "ignore" },
      returning: "none"
    });
  }

  /** A row as the service reads it: `{ id, chatId, inviteId, invitedBy }`. */
  const asInvite = (row) => ({
    id: String(row.id), chatId: String(row.conversationId), inviteId: String(row.inviteId), invitedBy: String(row.invitedBy)
  });
  const read = async (filters, options) =>
    (await chatInvites.queryAll({ filters, sort: ["id"], fields: ["conversationId", "inviteId", "invitedBy"] }, passedOn(options))).map(asInvite);

  /** The rows of the invitations that bring their person into a room, oldest first. */
  const ofChat = (chatId, options) => read({ conversationId: String(chatId) }, options);

  /** The home's rows, oldest first. */
  const ofHome = (options) => read({}, options);

  /**
   * Of some of the home's invitations into a room (`rows`, ofChat's or ofHome's), those whose person
   * has joined the home by them, each `{ id, chatId, inviteId, invitedBy, userId }`: only when there are any rows, the
   * active memberships that came of them, in one statement.
   */
  // Knex: report - the home's active memberships that came of some invitations, rooted at the memberships' join source
  // (uq_workspace_memberships_workspace_user leads with the home)
  async function joinedBy(options, rows) {
    if (!rows.length) return [];
    const member = await memberships.joinSource(
      { alias: "m", filters: { workspace: String(homeOf(options)), status: "active" }, columns: ["userId", "acceptedInviteId"] },
      passedOn(options)
    );
    const joined = await member.query
      .whereIn(member.column("acceptedInviteId"), rows.map((row) => row.inviteId))
      .select({ userId: member.column("userId"), inviteId: member.column("acceptedInviteId") });
    const byInvite = new Map(joined.map((row) => [String(row.inviteId), String(row.userId)]));
    return rows.filter((row) => byInvite.has(row.inviteId)).map((row) => ({ ...row, userId: byInvite.get(row.inviteId) }));
  }

  /** Forgets some of the home's rows, by id. */
  async function forget(ids, options) {
    if (!ids.length) return;
    await chatInvites.deleteWhere({ ids: ids.map(String) }, { ...passedOn(options), returning: "none" });
  }

  return Object.freeze({
    remember,
    ofChat,
    ofHome,
    joinedBy,
    forget
  });
}
