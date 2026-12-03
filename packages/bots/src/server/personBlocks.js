import { BotsError } from "./botsError.js";
import { isId } from "./botRows.js";
import { createCallerReaders } from "./records/recordRows.js";

// Blocking people in a home (D-227), the members service's part of it: a person's list (with names, for Settings),
// blocking and unblocking someone, and refusing the caller reaching someone who blocked them. Where blocking applies in
// a chat (a direct message, a reaction, no "@", no notification) is botChat.js's and pushQueueRepository.js's.

/**
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 */
export function createPersonBlocks({ records }) {
  const { chats } = records;
  const { personOf } = createCallerReaders();

  /**
   * Refuses the caller reaching a person who blocked them (D-227): a direct chat with them, a message in it or a
   * reaction to theirs is 409 `bots_person_blocked`, without saying more than that they can't message them.
   */
  async function refuseIfBlocked(userId, options) {
    if (isId(userId) && await records.blocks.hasBlocked(userId, personOf(options), options)) {
      throw new BotsError(409, "You can't message this person.", { code: "bots_person_blocked" });
    }
  }

  /**
   * Refuses the caller bringing people into a room when one of them blocked the caller (D-227): 409
   * `bots_person_blocked`, so a private room can't stand in for the direct chat they can't have. One read, however many.
   * @param {string[]} userIds
   */
  async function refuseIfAnyBlocked(userIds, options) {
    const ids = userIds.map(String).filter(isId);
    if (!ids.length) return;
    const me = personOf(options);
    if ((await records.blocks.blockedPairs(ids, [me], options)).size) {
      throw new BotsError(409, "You can't add someone who blocked you.", { code: "bots_person_blocked" });
    }
  }

  /** The ids of the people the caller blocked in the home (D-227). */
  const blocked = (options) => records.blocks.blockedByMe(options);

  /**
   * The people the caller blocked in the home with their names, and whether anyone else is in the home (`others`), for
   * Settings (D-227): a home of one person, as any copy of Mercbot on its own has, has no one to block. Three reads,
   * however many people.
   */
  async function blockedPeople(options) {
    const me = personOf(options);
    // JSKIT's memberships answer a home's active member ids, with no count or "anyone else" read; a home's members are
    // its people, a handful, so whether one isn't the caller is asked of those ids.
    const [ids, members] = await Promise.all([blocked(options), chats.everyoneIn(options)]);
    const named = await chats.names(ids, options);
    return {
      blocked: ids,
      people: ids.map((id) => ({ id, name: named.get(id) || "Someone" })),
      others: members.some((id) => String(id) !== me)
    };
  }

  /**
   * The caller blocks a person of the home (D-227): 400 `bots_block_self` for themselves, 404 `bots_person_not_found`
   * for someone who isn't an active member of the home. Blocking them again changes nothing. Answers the caller's list.
   */
  async function block(userId, options) {
    const other = String(userId ?? "");
    if (other === personOf(options)) throw new BotsError(400, "You can't block yourself.", { code: "bots_block_self" });
    if (!isId(other) || !(await chats.isHomeMember(other, options))) {
      throw new BotsError(404, "Person not found.", { code: "bots_person_not_found" });
    }
    await records.blocks.block(other, options);
    return { blocked: await blocked(options) };
  }

  /** The caller unblocks a person (D-227); one they hadn't blocked changes nothing. Answers the caller's list. */
  async function unblock(userId, options) {
    const other = String(userId ?? "");
    if (isId(other)) await records.blocks.unblock(other, options);
    return { blocked: await blocked(options) };
  }

  return Object.freeze({
    refuseIfBlocked,
    refuseIfAnyBlocked,
    blocked,
    blockedPeople,
    block,
    unblock
  });
}
