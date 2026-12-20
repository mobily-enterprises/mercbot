import { saidByServer } from "./accountApi.js";
import { botsApi } from "./botsApi.js";
import { chatsApi } from "./chatsApi.js";

/**
 * A bot's secure form answered and a request between bots cancelled from its card, the same in the shell's chats
 * (useChatActions.js) and in an app's chat (AppBotChat.vue, D-147). `chatId()` is the open chat's; `appendMessages`
 * puts what the server answered in that chat, and `requestReply` asks its bots to carry on after the card.
 * @param {{
 *   chatId: () => string | null,
 *   appendMessages: (chatId: string, messages: object[]) => void,
 *   requestReply: (chatId: string, options: { afterCard: boolean }) => Promise<unknown>,
 *   reportFailure: import("../../types.js").ReportFailure
 * }} options
 */
export function useCardActions({ chatId, appendMessages, requestReply, reportFailure }) {
  // The person's answer on a bot's secure form; then the bot carries on.
  async function answerSecureForm({ message, answer }) {
    const id = chatId();
    if (!id) return;
    try {
      const result = await chatsApi.settleSecureForm(id, message.id, answer);
      appendMessages(id, result.messages);
    } catch (error) {
      reportFailure(saidByServer(error, "That didn't go through. Try again."), error);
      return;
    }
    await requestReply(id, { afterCard: true });
  }

  // The person stops a request between bots from its card (D-46), and the cards update on their own: asked once while
  // it's on its way; a failure tells the card, which can be pressed again.
  const requestsCancelling = new Set();
  async function cancelRequest(requestId, onFail = () => {}) {
    if (requestsCancelling.has(requestId)) return;
    requestsCancelling.add(requestId);
    try {
      await botsApi.cancelRequest(requestId);
    } catch (error) {
      onFail();
      reportFailure(saidByServer(error, "That request couldn't be cancelled. Try again."), error);
    } finally {
      requestsCancelling.delete(requestId);
    }
  }

  return { answerSecureForm, cancelRequest };
}
