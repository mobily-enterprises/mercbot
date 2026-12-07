// A bot's own question to its person (ask_with_options, D-173) and the pick that answers it, with the few reads a reply's
// turns share: who is in the chat, the messages after one, and who pays for a seat's turn.
import { AWAKE_MS, awakeBots } from "../shared/awake.js";

/**
 * Who is in a chat for R3 (addressedBots): its people, its bots, whether its bots join in (D-115, D-129), and, when they
 * don't, the bots awake in it (D-174): those whose reply to a person there is under AWAKE_MS old, read in one query of
 * the bots' messages since.
 */
export async function presentIn({ chats, turns }, chatId, joinIn, call) {
  const [people, bots] = await Promise.all([chats.people(chatId, call), chats.bots(chatId, call)]);
  if (joinIn || people.length <= 1) return { people, bots, joinIn };
  const now = Date.now();
  const since = await turns.messages(chatId, { role: "bot", kind: "text", createdSince: new Date(now - AWAKE_MS).toISOString() }, {}, call);
  return { people, bots, joinIn, awake: awakeBots(since, now) };
}

/** The messages after a message id; every one when there is none yet (0: nothing read or answered). */
export const newerThan = (id) => (Number(id) > 0 ? { afterId: String(id) } : {});

/**
 * The chat a call is for, as the meter records it (D-73, amended 7 Dec 2026): its id, its kind ("app" for an app's
 * chat, the Builder's for the app or a person's inside it; "direct" for a person's one-to-one chat with a bot; "room"
 * otherwise) and, for an app's chat, its app.
 * @param {{ id: string | number, app_id?: string | null, bot_app_id?: string | null, direct_bot_id?: string | null }} chat
 */
export function chatPlace(chat) {
  const appId = chat.app_id ?? chat.bot_app_id ?? null;
  const chatKind = appId != null ? "app" : chat.direct_bot_id != null ? "direct" : "room";
  return { chatId: String(chat.id), chatKind, appId: appId == null ? null : String(appId) };
}

// What a person's reply is for (usage_events.purpose), by its kind of chat.
const REPLY_PURPOSES = Object.freeze({ direct: "reply", room: "room_reply", app: "app_chat" });

/** The person's message a turn answers as the meter names it (turnId), or null for none (0). */
export const turnOf = (asked) => (Number(asked) > 0 ? String(Number(asked)) : null);

/**
 * Who pays for a seat's turn (R8): the person it works for, in its home; its chat, and the person's message whose turn
 * it is (`asked`, 0 for none), which every call the turn makes carries (D-73). `purpose` names what it is for, a
 * person's reply by its kind of chat unless given.
 * @param {object} seat
 * @param {{ asked?: number | string | null, purpose?: string }} [turn]
 */
export function meteredAs(seat, { asked = 0, purpose } = {}) {
  const place = chatPlace({ ...seat.chat, id: seat.chat_id });
  return {
    userId: seat.user_id,
    botId: seat.id,
    workspaceId: seat.workspace_id,
    ...place,
    turnId: turnOf(asked),
    purpose: purpose ?? REPLY_PURPOSES[place.chatKind]
  };
}

/**
 * The bot's own question card in its chat (ask_with_options) still waiting for its person's pick, or null. While one is
 * open the bot waits for the answer: its goal's rounds don't run (chatTurns.js), and the pick starts its reply.
 * @param {{ latestMessage: Function }} turns records.turns
 * @param {{ id: string, chat_id: string }} seat
 * @param {import("./types.js").CallOptions} call
 */
export async function openQuestion(turns, seat, call) {
  const card = await turns.latestMessage(seat.chat_id, { role: "bot", kind: "choice", authorBotId: String(seat.id) }, call);
  return card?.body?.purpose === "question" && !card.body.chosen && !card.body.inactive ? card : null;
}

/**
 * The bot's question card its person answered while the reply that asked it still held the bot's run: the reply the
 * page asked for after the pick found the bot busy, so the pick is answered now, as after a card, unless the bot has
 * said something since the card. Answers `answerPicked(seat, input, call)`.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 * @param {import("./chatSeats.js").ChatSeats} dependencies.seats
 * @param {import("./types.js").BotHistory} dependencies.chatHistory
 * @param {import("./types.js").Goals} dependencies.goals
 * @param {import("@local/account/server/types").Meter} dependencies.meter
 * @param {{ runReply: Function }} dependencies.handover the replies kept while they run (replyHandover.js)
 */
export function createPickAnswers({ records, seats, chatHistory, goals, meter, handover }) {
  return async function answerPicked(seat, input, call) {
    if (input.followUp) return;
    const card = await records.turns.latestMessage(seat.chat_id, { role: "bot", kind: "choice", authorBotId: seat.id }, call);
    if (card?.body?.purpose !== "question" || !card.body.chosen) return;
    if (await records.turns.latestMessage(seat.chat_id, { role: "bot", kind: "text", authorBotId: seat.id, ...newerThan(card.id) }, call)) return;
    const latest = await records.turns.latestMessage(seat.chat_id, { role: "user", kind: "text" }, call);
    const askerId = String(card.body.for?.id || latest?.authorUserId || "");
    const fresh = askerId ? await seats.seatIn(seat.chat_id, seat.id, askerId, call) : null;
    if (!fresh?.chat_bot_id || fresh.chat.archived_at || fresh.archived_at) return;
    // Its person may stop it, as any reply (D-172).
    if (!(await chatHistory.claimReply(fresh, { stoppable: true }))) return;
    await goals.resume(fresh.chat_bot_id);
    const present = await presentIn(records, seat.chat_id, seat.chat?.bots_join_in, call);
    const turn = { ...input, connected: null, waiting: "", holdEnding: "", afterCard: true, asked: Number(latest?.id) || 0 };
    await meter.track(meteredAs(fresh, { asked: turn.asked }), () => handover.runReply(fresh, turn, seats.readerOf(fresh), null, present));
  };
}
