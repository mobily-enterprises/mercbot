import { saidByServer } from "./accountApi.js";
import { botsApi } from "./botsApi.js";
import { chatsApi } from "./chatsApi.js";
import { copyPictureToClipboard } from "./messageMenus.js";

/**
 * How a chat's bots answer what's written (R3): none in a chat of people only; in a chat of one person, every bot, so
 * the page shows them working at once; with several people only the bots called, so the page shows one working only
 * once the server says it started.
 */
const answering = (chat) => {
  const bots = (chat.bots || []).filter((bot) => !bot.archived);
  if (!bots.length) return "none";
  return (chat.people || []).length > 1 ? "called" : "all";
};

/**
 * What the person does in the open chat: send and retry, react, answer cards, settle drafts and secure forms, start a
 * discussion, cancel a request between bots, stop their bots' work (D-172), and copy a message or a picture. Each step that reaches the server then asks the chat's bots
 * for their reply where the chat goes on.
 * @param {{
 *   currentChat: import("vue").ComputedRef<import("../../types.js").Chat | null>,
 *   store: import("../../types.js").ChatMessages,
 *   work: import("../../types.js").ChatWork,
 *   reportFailure: import("../../types.js").ReportFailure,
 *   notify: (message: string) => void,
 *   openAddBots: (screen: "describe" | "teams") => void,
 *   me: () => string,
 *   drafts?: import("vue").Ref<Record<string, string>>
 * }} options `openAddBots` opens Add bots on Describe what you need or its ready-made sets (D-105, D-109); `me` is the person;
 *   `drafts` the shell's unsent messages by chat (useDrafts.js)
 */
export function useChatActions({ currentChat, store, work, reportFailure, notify, openAddBots, me, drafts = null }) {
  const { messagesByChat, updateChat, appendMessages, replaceMessage, removeMessage } = store;
  const { playMood, requestReply } = work;

  /**
   * The bots' reply to what the person just wrote, as R3 has them answer. The bot's reaction to it came with the message
   * as it was sent, picked on the server with no AI call (D-155, amended 7 Dec 2026): nothing more is asked for it.
   */
  function replyTo(chat) {
    const how = answering(chat);
    if (how === "none") return null;
    if (how === "called") return requestReply(chat.id, { untilStarted: true });
    return requestReply(chat.id);
  }

  async function send(payload, retryOf = null) {
    const chat = currentChat.value;
    if (!chat) return;
    const pending = retryOf || { id: `pending-${Date.now()}`, kind: "text", role: "user", authorUserId: me(), authorBotId: null, body: { ...payload } };
    const others = (messagesByChat.value[chat.id] || []).filter((message) => message.id !== pending.id);
    messagesByChat.value = { ...messagesByChat.value, [chat.id]: [...others, { ...pending, pending: true, failed: false }] };
    updateChat({ id: chat.id, lastActivityAt: new Date().toISOString() });
    let result;
    try {
      result = await chatsApi.send(chat.id, { ...payload, clientId: pending.id });
    } catch (error) {
      replaceMessage(chat.id, { ...pending, payload, pending: false, failed: true });
      // A refusal says why (a chat archived meanwhile: unarchive it to write there; a limit; a right gone).
      reportFailure(saidByServer(error, "Your message didn't send."), error);
      return;
    }
    removeMessage(chat.id, pending.id);
    appendMessages(chat.id, result.messages);
    if (result.chat) updateChat(result.chat);
    await replyTo(chat);
  }

  function retry(message) {
    const chat = currentChat.value;
    if (!chat) return;
    if (message.kind === "error") {
      removeMessage(chat.id, message.id);
      // The reply to a card's answer is asked for as one again (D-204).
      if (message.afterCard) requestReply(chat.id, { afterCard: true });
      else replyTo(chat);
    } else if (message.failed) {
      send(message.payload, message);
    }
  }

  async function react({ message, emoji }) {
    const chatId = currentChat.value.id;
    // Shown at once under the person's own key, as the server keeps it ("user:<id>"), till its answer replaces it.
    const reactions = { ...message.body.reactions };
    if (emoji) reactions[`user:${me()}`] = emoji;
    else delete reactions[`user:${me()}`];
    replaceMessage(chatId, { ...message, body: { ...message.body, reactions } });
    if (emoji) playMood(chatId, [["happy", 2000]]);
    try {
      const result = await chatsApi.react(chatId, message.id, emoji);
      for (const updated of result.messages) replaceMessage(chatId, updated);
    } catch (error) {
      replaceMessage(chatId, message);
      reportFailure(saidByServer(error, "That reaction didn't stick. Try again."), error);
    }
  }

  // Question cards: the picks are the answer, then the bots reply. A card is answered once: pressed again before the
  // server has the first answer, nothing more is sent.
  const cardsAnswering = new Set();
  async function answerChoice({ message, selected, repository = null }) {
    const chat = currentChat.value;
    const chatId = chat.id;
    const card = `${chatId}:${message.id}`;
    if (cardsAnswering.has(card)) return;
    cardsAnswering.add(card);
    try {
      const result = await chatsApi.answer(chatId, message.id, selected, repository);
      appendMessages(chatId, result.messages);
      if (result.chat) updateChat(result.chat);
      // What the home is for (D-109): the welcome chat carries on by itself, and Add bots opens on Describe what you need
      // ("describe") or its ready-made sets ("teams"), where nothing is added until Add; null is Not now.
      if ("addBots" in result) {
        if (result.addBots) openAddBots(result.addBots);
        return;
      }
      // The chat the card was in, as it is now while it's still open: another may have opened meanwhile.
      if ((currentChat.value?.id === chatId ? currentChat.value : chat).onboardingStep) return;
    } catch (error) {
      reportFailure(saidByServer(error, "That answer didn't go through. Try again."), error);
      return;
    } finally {
      cardsAnswering.delete(card);
    }
    await requestReply(chatId, { afterCard: true });
  }

  // Send or Discard on a draft the bot wrote. An email from a connected mailbox has gone already; anything else the bot
  // sends after Send. Discard has nothing to undo on failure.
  function keepDraftCard() {}
  async function settleDraft({ message, answer, onFail = keepDraftCard }) {
    const chatId = currentChat.value.id;
    let result;
    try {
      result = await chatsApi.settleDraft(chatId, message.id, answer);
      appendMessages(chatId, result.messages);
    } catch (error) {
      // A Send that may have gone all the same: the server keeps the card pending, marked `unsure`, and so does the card
      // shown here, whose note says where to look before Send is pressed again.
      if (error?.code === "bots_draft_send_unsure") replaceMessage(chatId, { ...message, body: { ...message.body, unsure: true } });
      onFail();
      reportFailure(saidByServer(error, "That didn't go through. Try again."), error);
      return;
    }
    if (answer.action === "send" && result.messages[0]?.body.status === "send") await requestReply(chatId, { afterCard: true });
  }

  // The person's answer on a bot's secure form; then the bot carries on.
  async function answerSecureForm({ message, answer }) {
    const chatId = currentChat.value.id;
    try {
      const result = await chatsApi.settleSecureForm(chatId, message.id, answer);
      appendMessages(chatId, result.messages);
    } catch (error) {
      reportFailure(saidByServer(error, "That didn't go through. Try again."), error);
      return;
    }
    await requestReply(chatId, { afterCard: true });
  }

  // A voice conversation (with a direct chat's bot) leaves a line in the chat it was in, with how long it lasted: the
  // chat the call started in, even if another is open by the time it ends.
  async function endVoiceConversation({ chatId, botId, seconds }) {
    try {
      const result = await chatsApi.voiceCall(chatId, botId, seconds);
      appendMessages(chatId, result.messages);
    } catch (error) {
      reportFailure(saidByServer(error, "The conversation's record didn't save."), error);
    }
  }

  // Discuss (D-115): the composer's words become a discussion card for the chat's bots, which says what it may cost and
  // waits for the person's Start; once it's there, the question leaves the composer of the chat it was asked in (the
  // shell's `drafts`, useDrafts.js), whichever chat is open by then, and `onDone` clears the open composer if it's that one.
  async function discuss({ question, onDone }) {
    const chatId = currentChat.value.id;
    try {
      appendMessages(chatId, (await chatsApi.discuss(chatId, question)).messages);
      if (drafts && chatId in drafts.value) {
        const { [chatId]: _asked, ...others } = drafts.value;
        drafts.value = others;
      }
      onDone();
    } catch (error) {
      reportFailure(saidByServer(error, "That discussion didn't start. Try again."), error);
    }
  }

  /**
   * Stop on the working line (D-172): the bots working for the person in the chat stop. Their line goes once the
   * server's events say they stopped, and the chat's "Stopped" line arrives as its messages do. A Stop with nothing to
   * end (the work finished meanwhile, or it's a request's or a discussion's, which stop from their cards) says so, and
   * one the server refuses (only the person a bot works for stops it) says why.
   */
  async function stopWork(chatId) {
    try {
      const { stopped } = await chatsApi.stopWork(chatId);
      if (!stopped) notify("Nothing here was running that Stop can end. A request between bots or a discussion stops from its own card.");
    } catch (error) {
      reportFailure(saidByServer(error, "That couldn't be stopped. Try again."), error);
    }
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

  async function copyToClipboard(text, done) {
    try {
      await navigator.clipboard.writeText(text);
      notify(done);
    } catch (error) {
      reportFailure("Couldn't copy to the clipboard.", error);
    }
  }

  const copyMessage = ({ text, what }) => copyToClipboard(text, `${what} copied`);

  // A picture's "Copy image".
  async function copyPicture(src) {
    try {
      await copyPictureToClipboard(src);
      notify("Image copied");
    } catch (error) {
      reportFailure("Couldn't copy the image.", error);
    }
  }

  return { send, retry, react, answerChoice, settleDraft, answerSecureForm, endVoiceConversation, discuss, stopWork, cancelRequest, copyToClipboard, copyMessage, copyPicture };
}
