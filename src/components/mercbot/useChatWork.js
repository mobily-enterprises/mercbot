import { ref } from "vue";
import { chatsApi, sleep } from "./chatsApi.js";
import { saidByServer } from "./accountApi.js";

const REPLY_GIVE_UP_MS = 20 * 60 * 1000;

/**
 * Per-chat working state: the status line, the bots working in it (each its own reply, R3), the chat's mood in the
 * sidebar, and asking the chat's bots for their reply. `store` holds the shell's messages (useChatMessages).
 * @param {{ store: import("../../types.js").ChatMessages }} options
 */
export function useChatWork({ store }) {
  const workByChat = ref({});
  const speakersByChat = ref({});
  // The step each working bot is on, by chat and bot ("" until it names one): several bots in a chat each show their own.
  const stepsByChat = ref({});
  // Whom each working bot works for, by chat and bot: its person's Stop ends it (D-172), so only they see Stop.
  const workingForByChat = ref({});
  // The bot that asked each working bot not in the chat (O22, the "working" event's `askedBy`), by chat and bot: the
  // status line draws it as the timeline names its lines (messageAuthors.js workingFaces).
  const askedByChat = ref({});
  const moodByChat = ref({});
  const moodTimers = new Map();
  // When the server's status line started saying what each chat's line shows (stepLine.js `at`): a chat read that answers
  // older words than an event already brought leaves the line as it is.
  const saidAt = new Map();

  /**
   * The chat's status line. `at` is when the server's line started saying it (a working event's, a chat read's), for a
   * status the server named; the page's own wording has none.
   */
  function setWork(chatId, status, at = null) {
    if (at) saidAt.set(chatId, at);
    workByChat.value = { ...workByChat.value, [chatId]: status };
    // The step as the chat's preview in the list, for a chat the page has: one it hasn't read yet (a chat a bot's task
    // just made) comes whole with its news, never as a row of the step alone, untitled and without its bot.
    if (status && store.knowsChat(chatId)) store.updateChat({ id: chatId, preview: status });
  }

  // Play a sequence of [mood, milliseconds] steps on a chat's avatar, ending at idle.
  function playMood(chatId, steps) {
    clearTimeout(moodTimers.get(chatId));
    const [first, ...rest] = steps;
    moodByChat.value = { ...moodByChat.value, [chatId]: first[0] };
    if (first[1] === Infinity) return;
    moodTimers.set(chatId, setTimeout(() => (rest.length ? playMood(chatId, rest) : playMood(chatId, [["idle", Infinity]])), first[1]));
  }

  // When this page last heard each bot stop in each chat ("<chatId> <botId>", performance.now()): a chat read sent
  // before then may still show it working, and is older news.
  const stoppedAt = new Map();
  // The chats whose work was last found ended by the server's whole word (a reconnect's catch-up, chatFromServer), its
  // end not heard while the page's stream was down: told apart from work heard ending (endedUnheard).
  const unheardEnds = new Set();

  /**
   * A bot started or finished working in a chat (the "working" event): the bots shown working there, and whom each
   * works for (`forUserId`, when the server named them), and the step it's on (`status`; one that names none keeps
   * the bot's last), and, for a bot another asked that isn't in the chat, the bot that asked it (`askedBy`).
   */
  function botWorking(chatId, botId, working, forUserId = null, status = "", askedBy = null) {
    const now = new Set(speakersByChat.value[chatId] || []);
    const workingFor = { ...(workingForByChat.value[chatId] || {}) };
    const steps = { ...(stepsByChat.value[chatId] || {}) };
    const asked = { ...(askedByChat.value[chatId] || {}) };
    if (working) {
      unheardEnds.delete(String(chatId));
      now.add(String(botId));
      if (forUserId) workingFor[String(botId)] = String(forUserId);
      steps[String(botId)] = status || steps[String(botId)] || "";
      if (askedBy) asked[String(botId)] = askedBy;
    } else {
      now.delete(String(botId));
      delete workingFor[String(botId)];
      delete steps[String(botId)];
      delete asked[String(botId)];
      stoppedAt.set(`${chatId} ${botId}`, performance.now());
    }
    speakersByChat.value = { ...speakersByChat.value, [chatId]: [...now] };
    workingForByChat.value = { ...workingForByChat.value, [chatId]: workingFor };
    stepsByChat.value = { ...stepsByChat.value, [chatId]: steps };
    askedByChat.value = { ...askedByChat.value, [chatId]: asked };
  }

  /** Whether the chat's work last ended unheard, found ended by the server's whole word (a reconnect's catch-up). */
  const endedUnheard = (chatId) => unheardEnds.has(String(chatId));

  /** Whether a bot works for `userId` in the chat now: their Stop there has something to end (D-172). */
  const worksFor = (chatId, userId) => Boolean(userId) && Object.values(workingForByChat.value[chatId] || {}).includes(String(userId));

  // A long reply finishes on the server in the background. Its page waits for the events to say it's done, and asks
  // again every 30 seconds in case the server running it went away (another then takes it over), for 20 minutes.
  // Each wait ends at the news or at its time, whichever comes first, and leaves nothing queued or timed behind it.
  const replyWaiters = new Map();
  function replyNews(chatId) {
    for (const done of [...(replyWaiters.get(chatId) || [])]) done();
  }
  function waitForReplyNews(chatId, ms) {
    return new Promise((resolve) => {
      const waiters = replyWaiters.get(chatId) || new Set();
      replyWaiters.set(chatId, waiters);
      const done = () => {
        clearTimeout(timer);
        waiters.delete(done);
        if (!waiters.size && replyWaiters.get(chatId) === waiters) replyWaiters.delete(chatId);
        resolve();
      };
      const timer = setTimeout(done, ms);
      waiters.add(done);
    });
  }

  // With several people in a chat, only the bots called answer (R3), and maybe none: the page shows a bot working only
  // once the server says one started (workStarted, from the events), and a reply with nothing in it shows nothing.
  const starts = new Map();
  function workStarted(chatId) {
    const start = starts.get(chatId);
    starts.delete(chatId);
    if (start) start();
  }

  /**
   * Asks the chat's bots for their reply and shows them working meanwhile.
   * @param {string} chatId
   * @param {{ untilStarted?: boolean, afterCard?: boolean }} [options] `untilStarted`: show nothing until the server says
   *   a bot started; `afterCard`: the reply follows a card's answer
   */
  async function requestReply(chatId, { untilStarted = false, afterCard = false } = {}) {
    let thinking = null;
    let started = false;
    const start = () => {
      started = true;
      playMood(chatId, [["attention", 500], ["thinking", 1000], ["working", Infinity]]);
      thinking = setTimeout(() => setWork(chatId, workByChat.value[chatId] || "Thinking it over"), 300);
    };
    if (untilStarted) starts.set(chatId, start);
    else start();
    try {
      // The reply comes after the newest message the page has (so a retry can't make two).
      const latest = [...(store.messagesByChat.value[chatId] || [])].reverse().find((message) => /^\d+$/u.test(String(message.id)));
      const after = latest ? latest.id : null;
      // A request that fails on the way (its server restarted or went away: a proxy's 5xx, or no answer) doesn't end the
      // wait: the reply is claimed on the server, so asking again picks it up, or another server takes it over, and so
      // does a 503 (a passing outage, such as sign-in's store unavailable). A refusal (4xx) ends it, and so does Mercbot's
      // own unexpected failure, a 500 with its reference (`details.ref`).
      const ask = () =>
        chatsApi
          .reply(chatId, after, { afterCard })
          .catch((error) => ((error?.status >= 400 && error?.status < 500) || (error?.status === 500 && error?.details?.ref)
            ? Promise.reject(error)
            : { pending: true }));
      let result = await ask();
      const giveUpAt = Date.now() + REPLY_GIVE_UP_MS;
      while (result.pending && Date.now() < giveUpAt) {
        await waitForReplyNews(chatId, 30000);
        result = await ask();
      }
      clearTimeout(thinking);
      if (starts.get(chatId) === start) starts.delete(chatId);
      // Still going after all that: the page stops asking without a word (the owner, 2026-12-19). The reply comes with
      // the chat's news like any message, a turn that dies says so from the server, and while the server says a bot
      // works here its working line and Stop stay; with none working, the page's own line goes.
      if (result.pending) {
        if (!(speakersByChat.value[chatId] || []).length) {
          setWork(chatId, "");
          playMood(chatId, [["idle", Infinity]]);
        }
        return;
      }
      // No bot was called: nothing to show.
      if (!started && !result.messages?.length) {
        if (result.chat) store.updateChat(result.chat);
        return;
      }
      playMood(chatId, [["concentrating", Infinity]]);
      await sleep(600);
      setWork(chatId, "");
      // Only the reply's messages the page doesn't have: one it has came through the chat's news or the person's own
      // action (a card answered while this answer was on its way), newer than this answer, which was made before.
      const have = new Set((store.messagesByChat.value[chatId] || []).map((message) => String(message.id)));
      store.appendMessages(chatId, (result.messages || []).filter((message) => !have.has(String(message.id))));
      if (result.chat) store.updateChat(result.chat);
      playMood(chatId, [["happy", 5000], ["settled", 3000]]);
    } catch (error) {
      clearTimeout(thinking);
      if (starts.get(chatId) === start) starts.delete(chatId);
      setWork(chatId, "");
      playMood(chatId, [["idle", Infinity]]);
      // A failed reply to a card's answer remembers it, so its Retry asks for the reply to the card again (D-204). A reply
      // the server refused says why (a limit reached, a bot archived). A failure's reference, which its text shows, is
      // kept for the line's Copy reference (messageMenus.js referenceOf).
      const text = saidByServer(error, "Couldn't get a reply.");
      const ref = error?.details?.ref;
      const shown = typeof ref === "string" && text.includes(`Ref ${ref}.`) ? { ref } : {};
      store.appendMessages(chatId, [{ id: `error-${Date.now()}`, kind: "error", role: "system", body: { text }, ...shown, ...(afterCard ? { afterCard } : {}) }]);
    }
  }

  /**
   * The bots working in chats as the server read them (ChatView's bots' `working`): a page opened, or a chat read again,
   * while a bot works shows it and its step as the pages open since it started do (R9). What events brought since the
   * read was sent stays: a step older than one heard, and a bot heard stopping after `sentAt` (the read's
   * performance.now() when it was sent; 0 for the page's first list, read before it listened). With `whole`, the read
   * is the server's whole word on these chats (the page's first list, a reconnect's): a bot it doesn't name stops
   * showing as working there, as one whose end this page didn't hear.
   * @param {Array<{ id: string, bots?: Array<{ botId: string, working?: { status: string | null, at: string | null, forUserId?: string } | null }> }>} chats
   * @param {{ whole?: boolean, sentAt?: number }} [options]
   */
  function chatFromServer(chats, { whole = false, sentAt = 0 } = {}) {
    for (const chat of chats) {
      const chatId = String(chat.id);
      const working = (chat.bots || []).filter((bot) => bot.working && !(stoppedAt.get(`${chatId} ${bot.botId}`) >= sentAt));
      if (whole) {
        for (const botId of speakersByChat.value[chatId] || []) {
          if (working.some((bot) => String(bot.botId) === botId)) continue;
          botWorking(chatId, botId, false);
          unheardEnds.add(chatId);
        }
        if (!working.length && workByChat.value[chatId]) {
          setWork(chatId, "");
          playMood(chatId, [["idle", Infinity]]);
        }
      }
      if (!working.length) continue;
      for (const bot of working) botWorking(chatId, bot.botId, true, bot.working.forUserId ?? null, bot.working.status || "");
      if (!["attention", "thinking", "working"].includes(moodByChat.value[chatId])) playMood(chatId, [["working", Infinity]]);
      const newest = working.filter((bot) => bot.working.status && bot.working.at).sort((a, b) => (a.working.at < b.working.at ? 1 : -1))[0];
      if (newest && !(saidAt.get(chatId) >= newest.working.at)) setWork(chatId, newest.working.status, newest.working.at);
      else if (!workByChat.value[chatId]) setWork(chatId, "Thinking it over");
    }
  }

  return {
    workByChat,
    speakersByChat,
    stepsByChat,
    askedByChat,
    worksFor,
    endedUnheard,
    moodByChat,
    setWork,
    playMood,
    botWorking,
    replyNews,
    workStarted,
    requestReply,
    chatFromServer
  };
}
