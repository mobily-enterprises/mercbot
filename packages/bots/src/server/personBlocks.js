import { BotsError } from "./botsError.js";
import { isId } from "./botRows.js";
import { createCallerReaders } from "./records/recordRows.js";

// Blocking people in a home (D-227), the members service's part of it: a person's list (with names, for Settings),
// blocking and unblocking someone, and refusing a direct chat with someone who blocked the caller. What blocking does in
// a chat (no direct messages, no "@", no notification) is botChat.js's and pushQueueRepository.js's.

/**
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 */
export function createPersonBlocks({ records }) {
  const { chats } = records;
  const { personOf } = createCallerReaders();

  /**
   * Refuses the caller's direct chat with a person who blocked them (D-227): 409 `bots_person_blocked`, without saying
   * more than that they can't message them.
   */
  async function refuseIfBlocked(userId, options) {
    if (isId(userId) && await records.blocks.hasBlocked(userId, personOf(options), options)) {
      throw new BotsError(409, "You can't message this person.", { code: "bots_person_blocked" });
    }
  }

  /** The ids of the people the caller blocked in the home (D-227). */
  const blocked = (options) => records.blocks.blockedByMe(options);

  /** The people the caller blocked in the home with their names, for Settings (D-227): two reads however many. */
  async function blockedPeople(options) {
    const ids = await blocked(options);
    const named = await chats.names(ids, options);
    return { blocked: ids, people: ids.map((id) => ({ id, name: named.get(id) || "Someone" })) };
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
    blocked,
    blockedPeople,
    block,
    unblock
  });
}
