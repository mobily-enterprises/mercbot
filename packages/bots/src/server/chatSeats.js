// A bot's seat in a chat as a turn uses it (D-112, R3–R5): the bot's own columns, its chat, its chat_bots row and the
// person it works for this turn. Every turn reads through the model's reader for that seat (D12), writes what it says
// into the chat under the bot's name, and tells the chat's people.
import { RunTakenOver } from "./runLease.js";

/**
 * A turn's seat: the bot's row (`id` is the bot's id, so what reads a bot row reads it), its chat (`chat`, `chat_id`),
 * its chat_bots id (`chat_bot_id`, and as agent-runtime's conversation `conversation_id`), its waiting hand-over and job
 * notes, where it reads the chat from (`reads_from_message_id`, null for its beginning), and the person the turn works
 * for (`user_id`). A request's bot not in the asking chat (O22) has no chat_bots
 * row: its `chat_bot_id` is null until it joins.
 * @param {object} bot records.bots row
 * @param {object} chat records.chats row
 * @param {object | null} chatBot records.chats.chatBotOf row
 * @param {string} askerId
 */
export function seatOf(bot, chat, chatBot, askerId) {
  const seated = chatBot ? String(chatBot.id) : null;
  return Object.freeze({
    ...bot,
    id: String(bot.id),
    workspace_id: String(chat.workspace_id ?? bot.workspace_id),
    chat,
    chat_id: String(chat.id),
    chat_bot_id: seated,
    conversation_id: seated,
    waiting_task: chatBot?.waiting_task ?? null,
    job_notes: chatBot?.job_notes ?? null,
    reads_from_message_id: chatBot?.reads_from_message_id == null ? null : String(chatBot.reads_from_message_id),
    user_id: String(askerId)
  });
}

/**
 * The seat of a bot asked by another (O22) as it posts in the asking chat: one with no seat there carries who asked it
 * (`askedBy`, { botId, name }), so each of its lines names them (say); a bot seated there is itself alone.
 * @param {object} seat
 * @param {{ botId: string, name: string } | null | undefined} askedBy
 */
export const askedSeat = (seat, askedBy) =>
  (askedBy && !seat.chat_bot_id ? Object.freeze({ ...seat, askedBy: { botId: String(askedBy.botId), name: String(askedBy.name || "") } }) : seat);

/** @typedef {ReturnType<typeof createChatSeats>} ChatSeats a bot's seats in chats, and what they say there */

/**
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 */
export function createChatSeats({ records, systemContext, notices }) {
  // An asked bot not in the chat names the bot that asked it (askedSeat), in its lines and its working events alike.
  const askedOf = (seat) => (seat.askedBy && !seat.chat_bot_id ? { askedBy: seat.askedBy } : {});

  /** The model's reader for a seat (D12): what everyone who can open its chat can open, for its person. */
  const readerOf = (seat) => ({
    context: records.readers.forBot({ homeId: seat.workspace_id, botId: seat.id, chatId: seat.chat_id, askerId: seat.user_id })
  });

  /** A bot's seat in a chat the call may read, for `askerId`, or null when the chat or the bot is gone. */
  async function seatIn(chatId, botId, askerId, options) {
    const [chat, bot] = await Promise.all([records.chats.find(String(chatId), options), records.bots.find(String(botId), options)]);
    if (!chat || !bot) return null;
    return seatOf(bot, chat, await records.chats.chatBotOf(String(botId), String(chatId), options), askerId);
  }

  /**
   * What the bot says in its chat: its messages under its name, Mercbot's lines (role system) under none. Each keeps the
   * bot's name as it was (`body.authorName`), so the chat still names it once the bot has left the chat or gone; an
   * asked bot not in the chat keeps the bot that asked it too (`body.askedBy`, askedSeat), so the chat shows "Learner,
   * asked by Mercbot".
   */
  function say(seat, messages, options) {
    const asBot = (message) => ({ ...message, authorBotId: seat.id, body: { ...message.body, authorName: seat.name, ...askedOf(seat) } });
    return records.messages.append(seat.chat_id, messages.map((message) => (message.role === "bot" ? asBot(message) : message)), options);
  }

  /**
   * The chat's people hear of it on bot-events (R9), every page of each: "messages" { chatId } and "working" { chatId,
   * botId, forUserId, working, status, at }, `forUserId` the person the work is for (whose Stop ends it, D-172), `at`
   * when the bot's status line started saying `status` (stepLine.js).
   */
  async function tell(chatId, event, options) {
    try {
      // Read at each piece of news, so whoever joined or left the chat meanwhile hears it or doesn't: their ids alone.
      const people = await records.chats.peopleIds(String(chatId), options);
      if (people.length) await notices.publishEach("bots", people, { ...event, chatId: String(chatId) });
    } catch (error) {
      console.warn("Telling a chat's people failed; they see it on their next read.", error);
    }
  }

  /** As tell, for several chats: their people in one read, then in one statement each chat's people hear of their own. */
  async function tellEach(chatIds, event, options) {
    try {
      const peopleOf = await records.chats.peopleOf(chatIds.map(String), options);
      await notices.publishMany("bots", [...peopleOf].map(([chatId, people]) => ({ keys: people.map((person) => person.user_id), event: { ...event, chatId } })));
    } catch (error) {
      console.warn("Telling chats' people failed; they see it on their next read.", error);
    }
  }

  const working = (seat, isWorking, status, options) =>
    tell(seat.chat_id, { type: "working", botId: seat.id, forUserId: String(seat.user_id), working: isWorking, ...(status ? { status } : {}), ...askedOf(seat) }, options);

  /** The step a working bot is on, as its status line says it from `at` (stepLine.js). */
  const doing = (seat, words, at, options) =>
    tell(seat.chat_id, { type: "working", botId: seat.id, forUserId: String(seat.user_id), working: true, status: words, at, ...askedOf(seat) }, options);

  /** A person's own context in a home, as work done for them reads (R4). */
  const personIn = (homeId, userId, why) =>
    systemContext(why).forWorkspaceUser(String(homeId), String(userId), { actorId: String(userId) });

  /**
   * Whether the person can still open the chat: they're in its home, and it's public or they're in it. Read in the
   * transaction of `options` if any: a person's reply is posted only for someone who can (R4).
   */
  async function opens(chatId, homeId, userId, options) {
    const theirs = { ...options, context: personIn(homeId, userId, "a person's reply is posted only where they can open its chat") };
    return Boolean(await records.chats.find(String(chatId), theirs)) && records.chats.isHomeMember(String(userId), theirs);
  }

  /**
   * Mercbot's line where a person's reply was dropped because they can no longer open its chat (R4: the reply may hold
   * what was theirs, so it goes, and nothing vanishes unsaid): "Stopped answering Kim.", with no reason ("Stopped
   * answering someone." when their name is gone), one event line under no name. Answers the lines written.
   */
  async function stoppedAnswering(chatId, userId, options) {
    const name = (await records.chats.names([String(userId)], options)).get(String(userId)) || "someone";
    const line = { kind: "event", role: "system", body: { text: `Stopped answering ${name}.` } };
    return records.messages.append(String(chatId), [line], options);
  }

  /**
   * Where a person's turn (their reply, its connect follow-up, a round of their goal) stands in its chat as it writes
   * there, in the transaction of `txOptions`: "open" while they can still open it, "left" once they can't (they left it,
   * or the home), "gone" once the chat itself is (its last person left a private room, which deletes it). The chat is
   * locked first, as a leave locks it, so nothing is written once they're out.
   */
  async function standing(seat, txOptions) {
    try {
      await records.chats.lock(seat.chat_id, txOptions);
    } catch (error) {
      if (error?.code === "bots_chat_not_found") return "gone";
      throw error;
    }
    return (await opens(seat.chat_id, seat.workspace_id, seat.user_id, txOptions)) ? "open" : "left";
  }

  /**
   * A person's turn about to post its reply, in the transaction that posts it (botReplies.js replyTurn): when its person
   * can no longer open the chat (standing), its run settles and Mercbot's line saying it stopped answering them is
   * posted in its place (stoppedAnswering), as the reply may hold what was theirs. A chat deleted meanwhile took the
   * run with it, and nobody is left to tell: nothing is said. Answers those lines (none for a chat gone), or null when
   * the reply is posted.
   * @param {object} seat
   * @param {(txOptions: object) => Promise<boolean>} settle the turn's run's settle: false once another server holds it
   * @param {object} txOptions
   */
  async function droppedReply(seat, settle, txOptions) {
    const stands = await standing(seat, txOptions);
    if (stands === "open") return null;
    if (stands === "gone") return [];
    if (!(await settle(txOptions))) throw new RunTakenOver(`Bot ${seat.id}'s reply in chat ${seat.chat_id}`);
    return stoppedAnswering(seat.chat_id, seat.user_id, txOptions);
  }

  /**
   * What a person's turn says before its reply is done (a status line, a sign-in line), said only while they can
   * still open its chat (standing), under its lock. Answers the lines written, or null when nothing was.
   * @param {object} seat
   * @param {object[]} messages
   * @param {object} options the turn's call
   */
  function sayWhileOpen(seat, messages, options) {
    return records.chats.withTransaction(options, async (txOptions) =>
      ((await standing(seat, txOptions)) === "open" ? say(seat, messages, txOptions) : null));
  }

  /**
   * A person's reply whose seat backgroundSeat didn't find, dropped: when its seat, chat and bot still stand, unarchived,
   * it's because the person can no longer open the chat, and Mercbot says it stopped answering them (stoppedAnswering),
   * which the chat's people hear of; a seat, chat or bot gone or archived says nothing (archiving says so itself).
   * Answers whether it said so.
   * @param {{ chatBotId: string, homeId: string, userId: string }} work
   * @param {string} why the system context's reason
   */
  async function sayDropped({ chatBotId, homeId, userId }, why) {
    if (!chatBotId || !userId) return false;
    const home = { context: systemContext(why).forWorkspace(String(homeId)) };
    const chatBot = await records.chats.chatBot(String(chatBotId), home);
    const [chat, bot] = chatBot
      ? await Promise.all([records.chats.find(String(chatBot.conversation_id), home), records.bots.find(String(chatBot.bot_id), home)])
      : [];
    if (!chat || !bot || chat.archived_at || bot.archived_at || (await opens(chat.id, homeId, userId, home))) return false;
    await stoppedAnswering(chat.id, userId, home);
    await tell(chat.id, { type: "messages" }, home);
    return true;
  }

  /**
   * A bot's seat for background work, as the person who set the work up (R4): a routine's maker, a watch's creator, an
   * app job's, a follow-up's or a request's person. Null when the seat, its chat or its bot is gone, the chat or the
   * bot is archived (D-101, D-108), or the person can no longer open the chat (they left it, or the home): nothing runs
   * where nobody may write. Answers the seat and its call, the model's reader.
   * @param {{ chatBotId: string, homeId: string, userId: string }} work
   * @param {string} why the system context's reason
   */
  async function backgroundSeat({ chatBotId, homeId, userId }, why) {
    if (!chatBotId || !userId) return null;
    const system = systemContext(why);
    const forPerson = { context: personIn(homeId, userId, why) };
    const chatBot = await records.chats.chatBot(String(chatBotId), { context: system.forWorkspace(String(homeId)) });
    if (!chatBot) return null;
    const chat = await records.chats.find(String(chatBot.conversation_id), forPerson);
    const bot = chat && await records.bots.find(String(chatBot.bot_id), forPerson);
    if (!chat || !bot || chat.archived_at || bot.archived_at) return null;
    // A public chat reads the same for anyone, so someone who left the home is found out by their membership.
    if (!(await records.chats.isHomeMember(String(userId), forPerson))) return null;
    const seat = seatOf(bot, chat, chatBot, userId);
    return { seat, call: readerOf(seat) };
  }

  return Object.freeze({
    seatOf,
    readerOf,
    seatIn,
    say,
    tell,
    tellEach,
    working,
    doing,
    backgroundSeat,
    droppedReply,
    sayWhileOpen,
    sayDropped
  });
}
