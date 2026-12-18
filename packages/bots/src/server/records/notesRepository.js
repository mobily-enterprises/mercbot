import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";
import { idOrNull, isId } from "./recordRows.js";

/** @typedef {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} CallOptions */
/**
 * A bot's note as its turns and its card read it: what it learned, the chat it learned it in, the other chats its facts
 * came from (empty for a note from before they were kept), whose turn it was (null for a routine's run), and when.
 * @typedef {{ id: string, botId: string, chatId: string, sourceChatIds: string[], text: string, createdBy: string | null, createdAt: string }} BotNote
 */

/** bot_notes filters beyond its `search: true` fields: some notes by id. */
export const NOTES_SEARCH = Object.freeze({
  ids: { type: "array", actualField: "id", filterOperator: "in" }
});

const NOTE_FIELDS = Object.freeze(["botId", "conversationId", "sourceChatIds", "text", "createdBy", "createdAt"]);

/**
 * A bot's notes (D-305): what it learns while it works, one fact a note, each the chat it was learned in's. Which notes
 * a call reads is the row policy's (rowPolicies.js ofReadableNote): pass the model's reader for a turn, the person's
 * options for their card.
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} resources
 */
export function createNotesRepository(resources) {
  const { botNotes, bots } = resources;

  /** @returns {BotNote} */
  const asNote = (record) => ({
    id: String(record.id),
    botId: String(record.botId),
    chatId: String(record.conversationId),
    sourceChatIds: (record.sourceChatIds ?? []).map(String),
    text: record.text,
    createdBy: idOrNull(record.createdBy),
    createdAt: record.createdAt
  });

  /**
   * The bot's notes the call may read, newest first: all of them, as a bot holds at most its limit (botNotes.js).
   * @param {string} botId
   * @param {CallOptions} options
   * @returns {Promise<BotNote[]>}
   */
  async function list(botId, options) {
    const records = await botNotes.queryAll({ filters: { botId: String(botId) }, sort: ["-id"], fields: [...NOTE_FIELDS] }, passedOn(options));
    return records.map(asNote);
  }

  /** One note of the bot's the call may read, or null. */
  async function find(botId, noteId, options) {
    if (!isId(String(noteId ?? ""))) return null;
    const filters = { botId: String(botId), ids: [String(noteId)] };
    const [found] = await botNotes.queryAll({ filters, fields: [...NOTE_FIELDS] }, passedOn(options));
    return found ? asNote(found) : null;
  }

  /** How many notes the bot holds in all its chats, counted holding its row, so the next add waits for this one. */
  async function heldUnderLock(botId, txOptions) {
    await bots.lock(String(botId), { ...passedOn(txOptions), lockMode: "noKeyUpdate", fields: ["id"] });
    const [{ held = 0 } = {}] = await botNotes.aggregate({ measures: { held: { count: "*" } }, filters: { botId: String(botId) } }, passedOn(txOptions));
    return Number(held);
  }

  /**
   * Adds a note unless the bot already holds `limit` (in all its chats), counted under its row's lock so two notes at
   * once (here or on another server) can't both pass it: `{ note }`, or `{ full: true }`. Pass the home's system
   * context: the limit counts every note of the bot, not only those one chat reads. `sourceChatIds`: the other chats its
   * facts came from (D-305), which decide where it's read.
   * @param {{ botId: string, chatId: string, sourceChatIds?: string[], text: string, createdBy?: string | null }} note
   * @param {number} limit
   * @param {CallOptions} options
   * @returns {Promise<{ note: BotNote } | { full: true }>}
   */
  function add({ botId, chatId, sourceChatIds = [], text, createdBy = null }, limit, options) {
    return botNotes.withTransaction(passedOn(options), async (txOptions) => {
      const held = await heldUnderLock(botId, txOptions);
      if (held >= limit) return { full: true };
      const made = await botNotes.create({
        botId: String(botId),
        conversationId: String(chatId),
        sourceChatIds: [...new Set(sourceChatIds.map(String))],
        text,
        createdBy: createdBy ? String(createdBy) : null
      }, { ...passedOn(txOptions), returning: "record" });
      return { note: asNote(made) };
    });
  }

  /**
   * Adds several notes of one bot in one chat at once (a notes file moved in, notesMove.js), with no other chats as
   * their sources, skipping a text the bot already noted in that chat, and those past the bot's `limit`:
   * `{ added, already, overLimit }` counts (`already` also counts a text the file repeats). Under the bot's lock.
   * @param {{ botId: string, chatId: string, texts: string[] }} notes
   * @param {number} limit
   * @param {CallOptions} options the home's system context
   */
  function addMany({ botId, chatId, texts }, limit, options) {
    return botNotes.withTransaction(passedOn(options), async (txOptions) => {
      const held = await heldUnderLock(botId, txOptions);
      const here = await botNotes.queryAll({ filters: { botId: String(botId), conversationId: String(chatId) }, fields: ["text"] }, passedOn(txOptions));
      const there = new Set(here.map((record) => record.text));
      const fresh = [...new Set(texts)].filter((text) => !there.has(text));
      const room = Math.max(0, limit - held);
      const taken = fresh.slice(0, room);
      if (taken.length) {
        const rows = taken.map((text) => ({ botId: String(botId), conversationId: String(chatId), text, createdBy: null }));
        await botNotes.createMany(rows, passedOn(txOptions));
      }
      return { added: taken.length, already: texts.length - fresh.length, overLimit: fresh.length - taken.length };
    });
  }

  /** Removes a note of the bot's the call may read; answers whether it was there. */
  async function remove(botId, noteId, options) {
    if (!(await find(botId, noteId, options))) return false;
    return (await botNotes.deleteWhere({ botId: String(botId), ids: [String(noteId)] }, { ...passedOn(options), returning: "count" })) > 0;
  }

  return Object.freeze({
    list,
    find,
    add,
    addMany,
    remove
  });
}
