/**
 * A chat's leader: the bot in it that alone uses the chat's computer and runs its routines. It's the bot chosen to lead
 * (`leadChatBotId`) while it's still in the chat and not archived, else the first such bot in the chat's order. A chat
 * with no bot, or only archived ones, has none.
 * @param {Array<{ chat_bot_id: string, bot_id: string, name: string, archived_at?: unknown }>} bots the chat's bots, in
 *   its order (chats.botsOf)
 * @param {string | number | null | undefined} leadChatBotId the bot chosen to lead, its chat_bots id
 * @returns {{ chatBotId: string, botId: string, botName: string } | null}
 */
export function leaderIn(bots, leadChatBotId) {
  const active = bots.filter((bot) => !bot.archived_at);
  const chosen = active.find((bot) => leadChatBotId != null && String(bot.chat_bot_id) === String(leadChatBotId)) ?? active[0];
  return chosen ? { chatBotId: String(chosen.chat_bot_id), botId: String(chosen.bot_id), botName: chosen.name } : null;
}
