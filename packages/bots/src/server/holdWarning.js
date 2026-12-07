import { meteredAs } from "./botPicks.js";

// A held computer's warning (D-153): a hand-over holds its computer awake for an hour at most, and 5 minutes before that
// ends its bot gets a turn of its own in its chat to keep what's on its screen before the computer sleeps.

/**
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context
 * @param {import("./chatSeats.js").ChatSeats} dependencies.seats the bot's background seat, for the hand-over's person
 * @param {import("./types.js").BotHistory} dependencies.chatHistory the chat's one reply at a time per bot (claimReply)
 * @param {import("@local/account/server/types").Meter} dependencies.meter
 * @param {(seat: object, input: object, call: object) => Promise<unknown>} dependencies.runReply botReplies' reply on
 *   its claimed run, kept among those its server hands over as it stops
 */
export function createHoldWarning({ records, systemContext, seats, chatHistory, meter, runReply }) {
  /**
   * A held computer's hold ends in 5 minutes (the computers' onHoldEnding): its bot gets a turn of its own in its chat,
   * for the person its hand-over waits on (the card's `for`), run as a person's reply is (D-48), with the warning's
   * prompt (replyPrompts.js) and no ask_for_help. Only while that hand-over is still unanswered: the bot's latest
   * hand-over card in the chat pending, and its seat waiting. Answers once the turn has ended, or false when the bot is
   * still replying in that chat, so the computer asks again.
   * @param {{ computerId: string, place: { chatBotId: string, chatId: string, botId: string, workspaceId: string } }} held
   */
  async function holdEnding({ place }) {
    const inHome = { context: systemContext("a held computer's hand-over is read to warn its bot").forWorkspace(String(place.workspaceId)) };
    const card = await records.turns.latestMessage(place.chatId, { role: "bot", kind: "handover", authorBotId: String(place.botId) }, inHome);
    if (card?.body.status !== "pending" || !card.body.for?.id) return true;
    const found = await seats.backgroundSeat(
      { chatBotId: place.chatBotId, homeId: place.workspaceId, userId: String(card.body.for.id) },
      "a held computer's warning"
    );
    if (!found?.seat.waiting_task) return true;
    const { seat, call } = found;
    if (!(await chatHistory.claimReply(seat, { stoppable: true }))) return false;
    await meter.track(
      // The computer's clock started it, not a message: in the chat, in no message's turn (D-73).
      meteredAs(seat, { purpose: "hold_warning" }),
      () => runReply(seat, { holdEnding: seat.waiting_task }, call)
    );
    return true;
  }

  return Object.freeze({ holdEnding });
}
