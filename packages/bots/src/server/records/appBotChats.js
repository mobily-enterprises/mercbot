// A person's own chats with apps' bots (D-147), made and read with the chat repository's own parts (chatRepository.js).

/**
 * A person's own chat with an app's bot (D-147), which the chat button inside the app opens: made once per person and
 * app (ux_conversations_bot_app), Private, the person and the bot its members, named after the app. When the app's bot
 * changes (its template brings one, its own is archived), the new one joins it; the old one stays a member until
 * someone removes it, as a new Builder joins the apps' chats (D-41). The chat repository's own parts do the work.
 */
/** An app's chat as the page gets it: never the chats its bots' replies were shown (D-305, conversations.shown_chats). */
export const withoutShownChats = ({ shown_chats: _shown, ...chat }) => chat;

export function appBotChatOf(
  { conversations, chatBots, chatPeople },
  { firstOf, asRow, personOf, madeOnce, create, seatBots, get, homeWide, systemContext }
) {
  /**
   * The person's chat with the app's bot as the app's chat button shows it: its id and whether it has something they
   * haven't read; null before they have one. Two reads.
   */
  async function appBotChatNews({ appId }, options) {
    const chat = await firstOf(conversations, { botAppId: String(appId), madeBy: personOf(options) }, options);
    if (!chat) return null;
    const place = await firstOf(chatPeople, { conversationId: String(chat.id), userId: personOf(options) }, options);
    return { chatId: String(chat.id), unread: Boolean(place?.unread) };
  }
  const forPage = (chat, joined) => ({ ...withoutShownChats(chat), joined });
  /**
   * The person's chat with the app's bot, made the first time, with whether that bot joined it now (`joined`): "made"
   * with the chat, "seated" in the chat it had (the app's bot changed), or null when it was there already, so the app's
   * own bot introduces itself once (D-148).
   */
  async function appBotChat({ appId, botId, title }, options) {
    const mine = { botAppId: String(appId), madeBy: personOf(options) };
    const findIt = async (callOptions) => asRow(await firstOf(conversations, mine, callOptions), callOptions);
    let made = false;
    const make = async () => {
      const chat = await create({ kind: "private", botAppId: String(appId), title, bots: [String(botId)] }, options);
      made = true;
      return chat;
    };
    const chat = await madeOnce(findIt, make, options);
    if (made) return forPage(chat, "made");
    if (await firstOf(chatBots, { conversationId: String(chat.id), botId: String(botId) }, options)) return forPage(chat, null);
    // The seat's insert claims the introduction (ON CONFLICT DO NOTHING): of two opens at once, one seats the bot.
    const seated = await seatBots(chat.id, [String(botId)], personOf(options), options);
    return forPage(await get(chat.id, options), seated.length ? "seated" : null);
  }
  /**
   * An app's chats put away as it's removed (D-149): its Builder's chat and every person's chat with its bot, archived at
   * the moment it was removed (`at`), not deleted. A chat archived before stays as it was. Everyone's, whoever removes it.
   */
  async function putAwayAppChats({ appId, at }, options) {
    const home = homeWide(options, systemContext("a removed app's chats are put away, everyone's"));
    await conversations.patchWhere({ ofApp: String(appId), archived: false }, { archivedAt: at, archivedBy: personOf(options) }, { ...home, returning: "none" });
  }

  /** An app's chats back as it's brought back (D-149): those its removal put away (archived at `at`), and only those. */
  async function bringBackAppChats({ appId, at }, options) {
    const home = homeWide(options, systemContext("a removed app's chats come back with it, everyone's"));
    await conversations.patchWhere({ ofApp: String(appId), archivedAtExactly: at }, { archivedAt: null, archivedBy: null }, { ...home, returning: "none" });
  }

  return { appBotChat, appBotChatNews, putAwayAppChats, bringBackAppChats };
}
