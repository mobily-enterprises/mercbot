import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { BotsError, archivedBotRefusal } from "./botsError.js";
import { cleanName } from "./botRows.js";
import { additionsChange, changeRefusal, mayChangeBot } from "./botAdditions.js";
import { createCallerReaders } from "./records/recordRows.js";
import { leadershipPasses, tellLeadChanges } from "./chatLeader.js";
import { HOME_TONE, TONES, TONE_LABELS, isTone, mayChangeTone } from "@local/homes/tones";

/**
 * The column a change of a bot's tone writes (D-276): a level, or null to follow its home's ("home"). Only the home's
 * owners change it (403 for anyone else, its maker and the home's admins too); any other value is refused (400).
 * @param {{ name: string }} bot
 * @param {unknown} value
 * @param {object} options the call's
 */
function toneChange(bot, value, options) {
  if (!mayChangeTone(options?.context)) {
    throw new BotsError(403, `Only the home's owners can change ${bot.name}'s tone.`, { code: "bots_tone_forbidden" });
  }
  if (value !== HOME_TONE && !isTone(value)) {
    const levels = TONES.map((tone) => `${TONE_LABELS[tone]} (${tone})`).join(", ");
    throw new BotsError(400, `Choose the home's tone (${HOME_TONE}) or one of the tones: ${levels}.`, {
      code: "bots_tone_invalid",
      params: { tones: [HOME_TONE, ...TONES] }
    });
  }
  return { tone: value === HOME_TONE ? null : value };
}

/**
 * A bot's settings, the home's for everyone in it (D-112): its name, its additions (D-98), its tone (D-276) and whether
 * it's the home's main bot; and a bot deleted. Every method takes the call's options last.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 * @param {import("@local/computer/server/types").Computer} dependencies.computer a deleted bot's direct chats' computers go with them
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {(botIds: string[], change: string, options: object) => Promise<void>} dependencies.tellHome everyone in the home
 *   hears a bot changed (botList.js)
 * @param {(botId: string, options: object) => Promise<object>} dependencies.listedBot the bot as Team lists it
 */
export function createBotSettings({ records, computer, notices, tellHome, listedBot }) {
  const { bots, chats, archives } = records;
  const { personOf } = createCallerReaders();

  /**
   * Changes a bot: its name and its additions (its maker and the home's owners and admins, as Team offers them: 403 for
   * anyone else), its tone ("home" to follow the home's, or a level: the home's owners only, D-276) and, with `main`,
   * makes it the home's main bot, the one that's never deleted or archived (the route lets only owners and admins). An
   * archived bot is refused (409): unarchive it first. Answers the bot as Team lists it.
   * @param {{ name?: unknown, additions?: unknown, tone?: unknown, main?: unknown }} patch
   */
  async function updateBot(botId, patch = {}, options) {
    const changed = await retryLostInsertRace(options, () => chats.withTransaction(options, async (txOptions) => {
      const bot = await bots.get(botId, txOptions);
      if (bot.archived_at) throw archivedBotRefusal(bot);
      const columns = {};
      const mayChange = mayChangeBot(bot.made_by, personOf(txOptions), txOptions);
      if (patch.name !== undefined) {
        if (!mayChange) {
          throw new BotsError(403, `Only the person who made ${bot.name} and the home's owners and admins can rename it.`, {
            code: "bots_rename_forbidden"
          });
        }
        columns.name = cleanName(patch.name);
      }
      if (patch.additions !== undefined) {
        if (!mayChange) throw new BotsError(403, changeRefusal(bot.name), { code: "bots_additions_forbidden" });
        Object.assign(columns, additionsChange(patch.additions));
      }
      if (patch.tone !== undefined) Object.assign(columns, toneChange(bot, patch.tone, txOptions));
      if (patch.main === true && !bot.is_main) {
        await bots.clearMain(txOptions);
        columns.is_main = true;
      }
      if (!Object.keys(columns).length) return null;
      await bots.update(bot.id, columns, txOptions);
      return bot;
    }));
    if (changed) await tellHome([changed.id], "changed", options);
    return listedBot(String(botId), options);
  }

  /**
   * Deletes a bot for everyone in the home, by whoever made it and the home's owners and admins (403 for anyone else),
   * never the main bot (409). Its seats in every chat go with it, and so does each person's direct chat with it
   * (ON DELETE CASCADE): those chats' computers and folders are removed; in every other chat it led, the next bot leads,
   * with the chat's computer and the bot's routines there (D-197), and where no bot is left its routines wait there,
   * paused, for the next; and what it wrote elsewhere stays, its author gone.
   * Everyone in the home hears it, and each person who had a direct chat with it that the chat is gone.
   */
  async function deleteBot(botId, options) {
    const person = personOf(options);
    const { bot, seats, direct, people, passed } = await chats.withTransaction(options, async (txOptions) => {
      const bot = await bots.get(botId, txOptions);
      if (!mayChangeBot(bot.made_by, person, txOptions)) {
        throw new BotsError(403, `Only the person who made ${bot.name} and the home's owners and admins can delete it.`, {
          code: "bots_delete_forbidden"
        });
      }
      if (bot.is_main) {
        throw new BotsError(409, `${bot.name} is this home's main bot, so it can't be deleted. Make another bot the main bot in Settings first.`, {
          code: "bots_main_bot_delete"
        });
      }
      // Every chat it's in, the private ones the person can't open too, read before they go.
      const everyone = archives.forEveryone(txOptions);
      const seats = await archives.seatsOf(bot.id, txOptions);
      const direct = (await chats.byIds(seats.map((seat) => seat.chatId), everyone))
        .filter((chat) => String(chat.direct_bot_id) === String(bot.id))
        .map((chat) => String(chat.id));
      const people = await chats.peopleOf(direct, everyone);
      const passed = await leadershipPasses(records, seats.filter((seat) => !direct.includes(seat.chatId)), everyone, { leaving: true });
      await bots.remove(bot.id, txOptions);
      return { bot, seats, direct, people, passed };
    });
    const homeId = String(bot.workspace_id);
    // Its direct chats' computers and folders, with one notice to every server however many chats there were.
    const seatsIn = (chatId) => seats.filter((seat) => seat.chatId === chatId).map((seat) => seat.id);
    const removed = direct.map((chatId) => ({ homeId, chatId, chatBotIds: seatsIn(chatId) }));
    await computer.chatsRemoved(removed)
      .catch((error) => console.warn("Removing a deleted bot's chats' computers failed; the hourly sweep removes them.", error?.message));
    // Each direct chat's person hears it went, in one statement however many there were.
    const gone = direct.map((chatId) => ({ keys: (people.get(chatId) ?? []).map((entry) => String(entry.user_id)), event: { type: "chat", chatId, change: "deleted" } }));
    await notices.publishMany("bots", gone)
      .catch((error) => console.warn("Telling people a chat went failed; they see it on their next read.", error));
    await tellLeadChanges(records, notices, passed, archives.forEveryone(options));
    await tellHome([bot.id], "deleted", options);
    return { deleted: String(bot.id) };
  }

  return Object.freeze({
    updateBot,
    deleteBot
  });
}
