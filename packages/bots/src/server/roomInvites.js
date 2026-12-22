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
// owners and admins read).

/**
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records
 * @param {{ addMembers: (chatId: string, picks: { people: string[] }, options: object) => Promise<unknown> }}
 *   dependencies.chats the chat routes' service (chatMembers.js), whose addMembers is the room's Invite
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context
 */
export function createRoomInvites({ records, chats, systemContext }) {
  const { chatInvites } = records;
  const { personOf } = createCallerReaders();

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
   * The home's invitation `inviteId`, just sent by the caller, brings its person into the room `chatId` too, once they
   * join. Answers the ids of the invitations that bring someone into the room. An invitation that isn't there is a 404:
   * the row's foreign key on workspace_invites refuses it (JSKIT offers no reader of invitations to ask first).
   */
  async function inviteToRoom(chatId, { inviteId } = {}, options) {
    if (!isId(inviteId)) throw new BotsError(400, "Say which invitation brings them in.", { code: "bots_chat_invite_missing" });
    const chat = await roomToInviteInto(chatId, options);
    try {
      await chatInvites.remember(chat.id, String(inviteId), options);
    } catch (error) {
      if (![error?.code, error?.cause?.code].includes("23503")) throw error;
      throw new BotsError(404, "That invitation isn't there: send it again.", { code: "bots_chat_invite_not_found" });
    }
    return { inviteIds: await chatInvites.ofChat(chat.id, options) };
  }

  /** The ids of the invitations that bring someone into the room, for its people. */
  async function roomInvites(chatId, options) {
    const chat = await roomToInviteInto(chatId, options);
    return { inviteIds: await chatInvites.ofChat(chat.id, options) };
  }

  /**
   * Everyone who joined the home by an invitation into a room is added to that room by who invited them, and the
   * invitation's room is forgotten. One the inviter can't add (they left the room, it went, someone blocked them) only
   * joins the home; a failure of the database's leaves the rest to the home's next change of people.
   * @param {string} homeId
   */
  async function joinInvitedRooms(homeId) {
    const home = { context: systemContext("people invited into a room join it").forWorkspace(String(homeId)) };
    const joined = await chatInvites.joinedBy(home);
    const done = [];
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

