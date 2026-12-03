import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";
import { createCallerReaders } from "./recordRows.js";

// The people each person blocked in a home (D-227): person_blocks, the home's rows (as chat_people are), each a blocker
// and a blocked person. A person reads and changes only their own list here; whether someone blocked the caller, or
// which of a message's readers blocked its author, answers only yes or no for those people, never anyone's list.

const idList = (actualField) => Object.freeze({ type: "array", actualField, filterOperator: "in", items: { type: "id" } });

/** person_blocks filters beyond its `search: true` fields: several blockers, several blocked people. */
export const BLOCK_SEARCH = Object.freeze({
  userIds: idList("userId"),
  blockedUserIds: idList("blockedUserId")
});

/**
 * @param {object} dependencies
 * @param {{ personBlocks: import("@jskit-ai/resource-runtime/server/types").ResourceHandle }} dependencies.resources
 */
export function createBlockRepository({ resources }) {
  const { personBlocks } = resources;
  const { personOf } = createCallerReaders();

  /** The ids of the people the caller blocked in the home, oldest first. */
  async function blockedByMe(options) {
    const rows = await personBlocks.queryAll({ filters: { userId: personOf(options) }, sort: ["id"], fields: ["blockedUserId"] }, passedOn(options));
    return rows.map((row) => String(row.blockedUserId));
  }

  /** Blocks a person for the caller; blocking them again changes nothing. */
  async function block(userId, options) {
    await personBlocks.createMany([{ userId: personOf(options), blockedUserId: String(userId) }], {
      ...passedOn(options),
      onConflict: { keys: ["workspaceId", "userId", "blockedUserId"], action: "ignore" },
      returning: "none"
    });
  }

  /** Unblocks a person for the caller; one they hadn't blocked changes nothing. */
  async function unblock(userId, options) {
    await personBlocks.deleteWhere({ userId: personOf(options), blockedUserId: String(userId) }, { ...passedOn(options), returning: "none" });
  }

  /** Whether `blockerId` blocked `blockedId` in the call's home. */
  async function hasBlocked(blockerId, blockedId, options) {
    const [row] = await personBlocks.queryAll(
      { filters: { userId: String(blockerId), blockedUserId: String(blockedId) }, fields: ["id"], take: 1 },
      passedOn(options)
    );
    return Boolean(row);
  }

  /**
   * Which of `readerIds` blocked one of `authorIds` in the call's home, as `"<reader>:<author>"` pairs: one read
   * however many readers and authors, for a message's "@".
   * @param {string[]} readerIds
   * @param {string[]} authorIds
   * @returns {Promise<Set<string>>}
   */
  async function blockedPairs(readerIds, authorIds, options) {
    if (!readerIds.length || !authorIds.length) return new Set();
    const rows = await personBlocks.queryAll(
      { filters: { userIds: readerIds.map(String), blockedUserIds: authorIds.map(String) }, fields: ["userId", "blockedUserId"] },
      passedOn(options)
    );
    return new Set(rows.map((row) => `${row.userId}:${row.blockedUserId}`));
  }

  return Object.freeze({
    blockedByMe,
    block,
    unblock,
    hasBlocked,
    blockedPairs
  });
}
