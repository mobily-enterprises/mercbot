// The home's Builder takes over an app update that couldn't bring the app's records along (D-169): the apps hand it
// the failure, written as the person who pressed Update, and it's posted in the app's chat with the Builder as theirs,
// as if they had sent it there, and the Builder answers it by itself, with no page waiting. Its reply is AI work,
// counted in Spending as any of the Builder's is.

/**
 * @param {{ sendMessage: Function, reply: Function }} chat the bots' chat routes' turns (botsService.chat)
 */
export function createBuilderTakeover(chat) {
  /**
   * Posts `text` in `chatId` as the call's person and starts the chat's bots' reply in the background, which a stopping
   * server hands over as any reply. Answers the message's id once it's posted.
   * @param {object} options the person's call options (the home and the person)
   * @param {{ chatId: string, text: string }} turn
   */
  async function builderTakesOver(options, { chatId, text }) {
    const { messages } = await chat.sendMessage(String(chatId), { text: String(text) }, options);
    const sent = messages.at(-1);
    chat.reply(String(chatId), { afterMessageId: sent?.id ?? null }, null, options)
      .catch((error) => console.warn("The Builder's reply to a failed update didn't start; the person can ask in its chat.", error));
    return { messageId: sent?.id ?? null };
  }

  return Object.freeze({ builderTakesOver });
}
