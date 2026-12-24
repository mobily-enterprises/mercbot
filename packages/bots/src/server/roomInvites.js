import { BotsError, chatNotFound, directChatRefusal } from "./botsError.js";
import { isDirect } from "./records/chatRepository.js";
import { createCallerReaders, isId } from "./records/recordRows.js";

// Inviting someone new into the home from a room (J10, plan item 40): one invitation that brings them into the home and
// that room. The home's invitation is JSKIT's, made as every invitation is (its route, with its checks of who may invite
// and its limits), where a copy turns invitations on; the room it brings its person into is kept here beside it
// (records.chatInvites). Once its person has joined the home by it, the home's change of people (botsService.js
// homeChanged) adds them to the room by the room's own Invite (chatInvites.js memberAdder), as the one who invited them,
// so the room says "Pat added Kim." and everyone in it, Kim too, hears of its members: the room calls them in. Until
// then the room's people who manage the home see them waiting, greyed, in the room's picture (the page reads which of
// the home's invitations are this room's, and matches them with the home's own list of invitations, which only its
// owners and admins read). Only an invitation of the home's still pending (JSKIT's workspaces.core reads them) brings
// someone in: a withdrawn or expired invitation's room is forgotten as the room's people read it, or the home's people
// change.

/**
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records
 * @param {{ addMembers: (chatId: string, picks: { people: string[] }, options: object) => Promise<unknown> }}
 *   dependencies.chats the chat routes' service (chatMembers.js), whose addMembers is the room's Invite
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context
 * @param {{
 *   findPendingByIdForWorkspace: (inviteId: string, workspaceId: string, options?: object) => Promise<{ expiresAt: string | null } | null>,
 *   listPendingByWorkspaceIdWithWorkspace: (workspaceId: string, options?: object) => Promise<Array<{ id: string }>>
 * }} dependencies.workspaceInvites workspaces.core's `repositories.workspaceInvites`: invitations and accounts are
 *   deployment-wide tables, read on no request
 */
export function createRoomInvites({ records, chats, systemContext, workspaceInvites }) {
  const { chatInvites } = records;
  const { homeOf, personOf } = createCallerReaders();
  // Pending and not past its time: nothing marks an invitation expired as its time passes (JSKIT's lists read the same).
  const open = (invite) => Boolean(invite) && (!invite.expiresAt || Date.parse(invite.expiresAt) > Date.now());
  /** The ids of the home's open pending invitations, in one read: one past its time is left out here too. */
  const pendingIn = async (homeId) => new Set((await workspaceInvites.listPendingByWorkspaceIdWithWorkspace(String(homeId), {}))
    .filter(open).map((invite) => String(invite.id)));

  /**
   * A room the caller may bring people into by an invitation: one they can open (else a 404, as for one that isn't
   * there) and are one of the people of, as the room's Invite asks; never a direct chat or the home's everyone chat.
   */
  async function roomToInviteInto(chatId, options) {
    if (!isId(chatId)) throw chatNotFound();
    const chat = await records.chats.get(String(chatId), options);
    if (isDirect(chat)) throw directChatRefusal(chat);
    if (chat.everyone) {
      throw new BotsError(409, "Everyone who joins the home is in this chat already: invite them to the home.", { code: "bots_chat_everyone" });
    }
    if (!(await records.chats.isPerson(chat.id, personOf(options), options))) {
      throw new BotsError(403, "Join the chat first to add someone to it.", { code: "bots_chat_join_first" });
    }
    return chat;
  }

  /**
   * The ids of the invitations still pending that bring someone into the room; the rows of the others are forgotten,
   * unless their person has joined the home by them and waits for joinInvitedRooms to add them.
   */
  async function waitingIn(chat, options) {
    const rows = await chatInvites.ofChat(chat.id, options);
    if (!rows.length) return [];
    const pending = await pendingIn(homeOf(options));
    const stale = rows.filter((row) => !pending.has(row.inviteId));
    if (stale.length) {
      const joined = new Set((await chatInvites.joinedBy(options, stale)).map((row) => row.id));
      await chatInvites.forget(stale.filter((row) => !joined.has(row.id)).map((row) => row.id), options);
    }
    return rows.filter((row) => pending.has(row.inviteId)).map((row) => row.inviteId);
  }

  /**
   * The home's invitation `inviteId`, just sent by the caller, brings its person into the room `chatId` too, once they
   * join. Answers the ids of the invitations that bring someone into the room. An invitation that isn't this home's, isn't
   * pending any more (withdrawn, answered, expired) or that someone else sent is a 404, the same answer, so a member
   * learns nothing of other people's invitations (the security review, 23 Dec 2026).
   */
  async function inviteToRoom(chatId, { inviteId } = {}, options) {
    if (!isId(inviteId)) throw new BotsError(400, "Say which invitation brings them in.", { code: "bots_chat_invite_missing" });
    const chat = await roomToInviteInto(chatId, options);
    const invite = await workspaceInvites.findPendingByIdForWorkspace(String(inviteId), String(homeOf(options)), {});
    if (!open(invite) || String(invite.invitedByUserId ?? "") !== String(personOf(options))) {
      throw new BotsError(404, "That invitation isn't there: send it again.", { code: "bots_chat_invite_not_found" });
    }
    await chatInvites.remember(chat.id, String(inviteId), options);
    return { inviteIds: await waitingIn(chat, options) };
  }

  /** The ids of the invitations that bring someone into the room, for its people. */
  async function roomInvites(chatId, options) {
    const chat = await roomToInviteInto(chatId, options);
    return { inviteIds: await waitingIn(chat, options) };
  }

  /**
   * Everyone who joined the home by an invitation into a room is added to that room by who invited them, and the
   * invitation's room is forgotten. One the inviter can't add (they left the room, it went, someone blocked them) only
   * joins the home; a failure of the database's leaves the rest to the home's next change of people. The rooms of
   * invitations no longer pending that nobody joined by (withdrawn, declined, expired) are forgotten too.
   * @param {string} homeId
   */
  async function joinInvitedRooms(homeId) {
    const home = { context: systemContext("people invited into a room join it").forWorkspace(String(homeId)) };
    const rows = await chatInvites.ofHome(home);
    const joined = await chatInvites.joinedBy(home, rows);
    const pending = rows.length ? await pendingIn(homeId) : new Set();
    const joinedIds = new Set(joined.map((row) => row.id));
    const done = rows.filter((row) => !pending.has(row.inviteId) && !joinedIds.has(row.id)).map((row) => row.id);
    try {
      for (const { id, chatId, invitedBy, userId } of joined) {
        const inviter = { context: systemContext("people invited into a room join it").forWorkspaceUser(String(homeId), invitedBy, { actorId: invitedBy }) };
        try {
          await chats.addMembers(chatId, { people: [userId] }, inviter);
        } catch (error) {
          if (!(error instanceof BotsError)) throw error;
        }
        done.push(id);
      }
    } finally {
      await chatInvites.forget(done, home);
    }
    return joined.map(({ chatId, userId }) => ({ chatId, userId }));
  }

  return Object.freeze({
    inviteToRoom,
    roomInvites,
    joinInvitedRooms
  });
}

