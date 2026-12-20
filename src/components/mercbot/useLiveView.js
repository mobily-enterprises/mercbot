import { computed, ref } from "vue";
import { saidByServer } from "./accountApi.js";
import { chatsApi } from "./chatsApi.js";
import { computerApi } from "./computerApi.js";
import { rememberCorner, rememberOpen, rememberedCorner, rememberedOpen } from "./livePeek.js";

/**
 * Why a take-over was refused, in plain words: its chat is gone for the person, or what the server said (the computer
 * didn't start, the chat is archived). Someone else having it never refuses: taking over
 * takes it from them (computerControl.js).
 */
function takeOverRefusal(error) {
  if (error?.status === 404) return "This chat's computer isn't there any more.";
  return saidByServer(error, "You couldn't take over just now. Try again.");
}

/**
 * A chat's computer, full screen (D-13, D14, D16, D-197): watching it, a person taking it over and handing it back, a
 * hand-over card's "I'm done", and teaching a bot a task on it. While a person has control, no bot acts on it; each
 * take-over and hand-back posts its line in the chat. `chatBotFace(chatId, botId)` answers a bot's face as the chat has
 * it, and `chatLeader(chatId)` the face of the bot that leads the chat, or null. The shell's chats have it, and an app's
 * chat (AppBotChat.vue, D-147) for its hand-over cards.
 * @param {{
 *   store: Pick<import("../../types.js").ChatMessages, "appendMessages" | "updateChat">,
 *   work: Pick<import("../../types.js").ChatWork, "setWork" | "requestReply">,
 *   chatBotFace: (chatId: string, botId: string) => object | null,
 *   chatLeader: (chatId: string) => object | null,
 *   reportFailure: import("../../types.js").ReportFailure
 * }} options
 */
export function useLiveView({ store, work, chatBotFace, chatLeader, reportFailure }) {
  // { chatId, botId (the bot being taught, or null), inControl, handover (the hand-over card, or null), teach, minimised }
  // while the live view is open.
  const liveView = ref(null);
  // The bot the view speaks of: the one being taught, else the chat's leader, which uses the computer.
  const liveBot = computed(() => {
    const open = liveView.value;
    if (!open) return null;
    return open.botId ? chatBotFace(open.chatId, open.botId) : chatLeader(open.chatId);
  });
  const isOpen = (chatId) => liveView.value?.chatId === String(chatId);

  /**
   * One computer is open at a time (D-185): opening another chat's puts the open one away as closing it does, so a
   * person still in control hands it back and its leader isn't left waiting.
   */
  function show(next) {
    const open = liveView.value;
    liveView.value = { handover: null, teach: false, ...next, botId: next.botId ? String(next.botId) : null, chatId: String(next.chatId), minimised: false };
    if (open && !isOpen(open.chatId) && open.inControl && !open.teach && !open.handover) handBack(open);
  }

  /**
   * Its screen, to watch; the one already open comes back full size as it is. `small` (Watch small, D-185 amended
   * 2026-12-07) opens it, or shrinks the one open, straight to the small live picture beside the chats.
   */
  function openComputer({ chatId, small = false }) {
    if (!isOpen(chatId)) show({ chatId, inControl: false });
    if (small) minimise();
    else restore();
  }

  /**
   * The live view shrinks to a small live picture beside the chats, and the person carries on; `restore` brings it back.
   * The small picture stays through the chat's turns until it's closed or brought back, and the chat remembers it in
   * this tab: coming back to the chat, after a reload too, shows it again (chatShown).
   */
  function minimise() {
    if (!liveView.value) return;
    liveView.value = { ...liveView.value, minimised: true };
    rememberOpen(liveView.value.chatId, true);
  }

  function restore() {
    if (!liveView.value) return;
    liveView.value = { ...liveView.value, minimised: false };
    rememberOpen(liveView.value.chatId, false);
  }

  // Which corner of the chats the small picture sits in (D-185, amended 2026-12-07), as last moved in this tab.
  const peekCorner = ref(rememberedCorner());
  function movePeek(corner) {
    peekCorner.value = corner;
    rememberCorner(corner);
  }

  /**
   * A chat shown: when it had its computer's small picture open in this tab, it shows again, unless a computer is open
   * full size (the person's attention is there) or this chat's is open already.
   */
  function chatShown(chatId) {
    const open = liveView.value;
    if (!chatId || !rememberedOpen(chatId) || (open && (!open.minimised || isOpen(chatId)))) return;
    openComputer({ chatId, small: true });
  }

  // Each chat's take-over while it's asked: a second ask (a second press anywhere) waits on the first, never posts again.
  const takingOver = new Map();

  /** The person takes the computer over: its leader leaves it alone until it's handed back. */
  function takeOver({ chatId, handover = null }) {
    const key = String(chatId);
    if (!takingOver.has(key)) takingOver.set(key, askTakeOver({ chatId: key, handover }).finally(() => takingOver.delete(key)));
    return takingOver.get(key);
  }

  async function askTakeOver({ chatId, handover }) {
    try {
      const result = await computerApi.takeOver(String(chatId));
      store.appendMessages(String(chatId), result.messages);
    } catch (error) {
      reportFailure(takeOverRefusal(error), error);
      return false;
    }
    show({ chatId, inControl: true, handover });
    return true;
  }

  /** The person hands the computer back to its leader (from the live view, or from the chat's details). */
  async function handBack({ chatId } = liveView.value || {}) {
    if (!chatId) return;
    if (isOpen(chatId)) liveView.value = { ...liveView.value, inControl: false };
    try {
      const result = await computerApi.handBack(String(chatId));
      store.appendMessages(String(chatId), result.messages);
    } catch (error) {
      reportFailure(saidByServer(error, "That didn't hand back. Try again."), error);
    }
  }

  /** A hand-over card's [Take over] (D-14): the chat's computer the bot is waiting on, with the card's "I'm done". */
  const takeOverFor = ({ message, chatId }) => takeOver({ chatId, handover: message });

  /** A file opened in its app on the chat's computer (D-23): the person works on it, so they take the computer over. */
  const workOnFile = ({ chatId }) => takeOver({ chatId });

  /**
   * Teach a bot a task: the chat's computer opens in control with the teach banner (teaching takes it over). Stopping
   * closes it, posts the "finished" message, and the bot learns in the background.
   */
  function teach({ botId, chatId }) {
    show({ botId, chatId, inControl: true, teach: true });
  }

  async function finishTeaching() {
    // Stopped twice (a second press while the first closes the view): the recording is saved once.
    if (!liveView.value) return;
    const { botId, chatId } = liveView.value;
    liveView.value = null;
    work.setWork(chatId, "Putting it together");
    try {
      const result = await chatsApi.teachStop(chatId, botId);
      store.appendMessages(chatId, result.messages);
    } catch (error) {
      work.setWork(chatId, "");
      // A refusal says why (only the person recording finishes it, D16): the server's words.
      reportFailure(saidByServer(error, "The recording didn't save. Try teaching it again."), error);
    }
  }

  // The hand-over cards being settled, by message id: a card asked again meanwhile (a second press, or the live view's
  // I'm done as well as the card's) is settled once.
  const settling = new Set();

  /**
   * A hand-over card settled ("I'm done" or "Can't do it"): the computer is handed back and the bot carries on.
   * `onFail` hears that it didn't go through, so the card can be pressed again.
   */
  async function settleHandover({ message, outcome, chatId, onFail = () => {} }) {
    const key = String(message.id);
    if (settling.has(key)) return;
    settling.add(key);
    // The card's own chat (the live view's when its I'm done settles it): another chat's computer left open stays open.
    const where = { chatId: String(chatId ?? liveView.value?.chatId) };
    if (isOpen(where.chatId)) liveView.value = null;
    try {
      const result = await chatsApi.settleHandover(where.chatId, message.id, outcome);
      store.appendMessages(where.chatId, result.messages);
      if (result.chat) store.updateChat(result.chat);
      await handBack({ chatId: where.chatId });
    } catch (error) {
      // A refusal says why (the card dealt with already, or someone else's to answer): the server's words.
      reportFailure(saidByServer(error, "That didn't go through. Try again."), error);
      onFail();
      return;
    } finally {
      settling.delete(key);
    }
    if (outcome === "done") await work.requestReply(where.chatId, { afterCard: true });
  }

  /** The live view closed: a person still in control hands the computer back, so its leader isn't left waiting. */
  async function closeLive() {
    const open = liveView.value;
    liveView.value = null;
    if (open) rememberOpen(open.chatId, false);
    if (open?.inControl && !open.teach && !open.handover) await handBack(open);
  }

  /**
   * The server says who has a chat's computer now (its "computer" event, D16). The live view on it, in this person's
   * control, goes back to watching when someone else took it over; answers whether it did.
   */
  function computerChanged({ chatId, control }, me) {
    const open = liveView.value;
    if (!open?.inControl || open.chatId !== String(chatId)) return false;
    if (control != null && String(control) === String(me)) return false;
    liveView.value = { ...open, inControl: false };
    return control != null;
  }

  return {
    liveView, liveBot, openComputer, minimise, restore, takeOver, takeOverFor, handBack, workOnFile, teach, finishTeaching, settleHandover, closeLive,
    computerChanged, peekCorner, movePeek, chatShown
  };
}
