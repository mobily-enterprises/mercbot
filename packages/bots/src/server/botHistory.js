import { SUMMARY_LIMITS, writeSummary } from "@jskit-ai/agent/server";
import { sendingFixedStart } from "@local/account/meter";
import { toModelHistory } from "./botAgent.js";
import { toHistoryMessage } from "./botRows.js";
import { chatPlace, turnOf } from "./botPicks.js";

const ROUTINE_RUNS_READ = 3;
const RECENT_MESSAGES_READ = 6;

/**
 * How much of a chat a bot carries (D-275, the owner's choice; JSKIT's own are sized for a whole 1M window): past 80,000
 * tokens since its last summary, a chat is summarised in the background, keeping its latest turns word for word, at
 * most 64 of them within 40,000; a reply that finds it past 100,000 summarises first. A returning person's first message
 * finds the provider's cache cold, so every token carried is paid in full then. The last-resort cut, at 120,000, is
 * the reply's own (botAgent.js HISTORY_CUT_TOKENS). The rest are JSKIT's.
 */
export const HISTORY_LIMITS = Object.freeze({
  ...SUMMARY_LIMITS,
  compactAt: 80000,
  keepTokens: 40000,
  keepTurns: 64,
  summariseNowAt: 100000
});

/**
 * What the summariser reads of a chat, without the state notes (D-275): each reply's stored steps start with the note
 * they were written after, which the model reads in its place, but it is the system's view of that moment, not
 * something said. In the summariser's text a note runs from its first line to the bot's first step after it.
 * @param {string} text transcriptText's
 */
function withoutStateNotes(text) {
  return text.replace(/^(?:Person: )?Current state, from the system\.[^\n]*(?:\n(?!Bot: |Bot used )[^\n]*)*\n?/gmu, "");
}

/**
 * What a bot reads before replying in a chat (D-48, R5): the chat's messages after its latest summary, each under its
 * author's name, the summaries kept between turns, and the saved runs that keep one reply per bot in a chat at a time.
 * Every read a turn makes takes the model's reader (records.readers.forBot) as its options. A chat's summary is the
 * chat's, read by each of its bots: the summary worker names only the chat, so its hooks read it through the chat's
 * reader too (summarised).
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context factory
 * @param {import("./types.js").ChatModel} dependencies.model
 * @param {import("@local/account/server/types").Meter} dependencies.meter
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {(work: Promise<unknown>) => void} dependencies.background runs work that outlives the request (backgroundWork.js)
 */
export function createBotHistory({ records, systemContext, model, meter, notices, background }) {
  const { messages, chats, directory } = records;

  /** Messages as the bots read them, each with its author's name: one read of the people's, one of the bots'. */
  async function named(rows, options) {
    const list = rows.map(toHistoryMessage);
    const people = await chats.names(list.map((message) => message.authorUserId), options);
    const bots = await directory.botNames(list.map((message) => message.authorBotId), options);
    return list.map((message) => {
      const authorName = message.authorUserId
        ? people.get(message.authorUserId)
        : message.authorBotId ? bots.get(message.authorBotId) : null;
      return authorName ? { ...message, authorName } : message;
    });
  }

  /**
   * The chat after its latest summary, as a turn reads it; summarised first if it has outgrown a reply (D-48). A bot
   * invited into a room with a long history reads it from its seat's start (`reads_from_message_id`): the summary only
   * when it was written up to its start or past it, and otherwise the chat from its start with none. `summarisedUpTo` is
   * the last message the summary it reads folded in (0 with none), so the turn knows which replies it keeps (D-305).
   * `building`: the chat is making an app (D-324), so it isn't summarised first.
   */
  async function chatHistory(seat, reader, { building = false } = {}) {
    // A chat making an app is never summarised while it is (D-324, building.js): its reply reads it whole, up to 700,000.
    if (!building) await compaction.ensureWithin(seat.chat_id);
    const { summary, after } = await compaction.current(seat.chat_id);
    const start = Number(seat.reads_from_message_id) || 0;
    const kept = !start || after >= start;
    const from = kept ? after : start - 1;
    return {
      summary: kept ? summary : "",
      summarisedUpTo: kept && summary ? after : 0,
      history: await named(await messages.messagesAfter(seat.chat_id, from, reader), reader)
    };
  }

  // What a routine run reads (D-57): its own last few runs, not the whole chat. Its instructions come
  // with its prompt. Reading weeks of chat for each run is what made a headline check expensive.
  async function routineHistory(seat, routineId, reader) {
    const runs = await messages.routineRuns(seat.chat_id, routineId, ROUTINE_RUNS_READ, reader);
    return { summary: "", history: await named(runs.reverse(), reader) };
  }

  // What a finished command's follow-up reads (D-60): the chat's last few messages, in words only. They
  // hold what the person wanted done with the result, without weeks of chat and every old tool call. A reply keeps the
  // other chats its turn was shown, as its words may carry them, so a note made from them keeps them (D-305).
  async function recentHistory(seat, reader) {
    const recent = await named((await messages.recentText(seat.chat_id, RECENT_MESSAGES_READ, reader)).reverse(), reader);
    const wordsOf = ({ text, shownChats }) => (shownChats ? { text, shownChats } : { text });
    return { summary: "", history: recent.map((message) => ({ ...message, body: wordsOf(message.body) })) };
  }

  // One reply per bot in a chat at a time, its steps saved as it goes (D-48, @jskit-ai/agent-runtime runs): the
  // runtime's conversation is the bot's seat in the chat (chat_bots.id), and the run knows its bot and its person, and
  // whether that person may stop it (`stoppable`, D-172: a reply's turn, not a request's step nor a discussion's turn).
  const runs = records.agent.createRuns();
  const claimReply = (seat, { stoppable = false } = {}) =>
    runs.claim(seat.chat_bot_id, { bot_id: seat.id, user_id: seat.user_id, stoppable });

  const SUMMARY_REASON = "a chat's summary is made from that chat's own messages, in its home";
  /**
   * The chat a summary is for, in its home: found through one of its bots (a chat with no bot left makes no model call,
   * so it has nothing to summarise). Its messages are read through the chat's own reader (records.readers.forChat, R1,
   * D12), which acts for no one: what the chat may read decides it, so no read can reach past the chat, and no person's
   * reach is borrowed. `before` is where its bots read it from together, the earliest of their seats' starts (0: one of
   * them reads it from its beginning): nothing before it is measured or summarised, so a bot joining a long room makes
   * no model call over the history it doesn't read.
   */
  async function summarised(chatId) {
    const across = { context: systemContext(SUMMARY_REASON) };
    // Its seats with its home: a seat's bot and chat are always there (its keys), so nothing more is read to place it.
    const seats = await directory.botsInChat(String(chatId), across, { withHome: true });
    if (!seats.length) return null;
    const place = { botId: seats[0].botId, workspaceId: seats[0].workspaceId };
    // A chat's only bot reads the summary alone, so it keeps what that bot did with its tools; with several, each reads
    // the others' words and records only (R5), so the summary holds no bot's tool calls.
    const reader = seats.length === 1 ? place.botId : null;
    const before = seats.some((seat) => seat.readsFrom == null) ? 0 : Math.min(...seats.map((seat) => Number(seat.readsFrom)));
    return { place, reader, before, options: { context: records.readers.forChat({ homeId: place.workspaceId, chatId: String(chatId) }) } };
  }

  // Summaries between turns (@jskit-ai/agent-runtime), one per chat: every message under its author's name, as the
  // chat's bots read it (summarised's reader).
  const compaction = records.agent.createSummaries({
    notices,
    model,
    app: "Mercbot",
    limits: HISTORY_LIMITS,
    // Its system text is the same in every home, so its calls are routed together (D-274); it reads no state note.
    summarize: (input) =>
      sendingFixedStart("chat-summary", () => writeSummary({ model, app: "Mercbot", ...input, text: withoutStateNotes(input.text), limits: HISTORY_LIMITS })),
    async history(chatId, { after }) {
      const found = await summarised(chatId);
      const from = found ? Math.max(Number(after) || 0, found.before - 1) : 0;
      const list = found ? await named(await messages.messagesAfter(String(chatId), from, found.options), found.options) : [];
      const toModel = async (given) => toModelHistory(given, { botId: found?.reader ?? null });
      return { messages: list, inherited: [], named: true, toModel };
    },
    // Metered to the chat's home and one of its bots, with no person: nobody asked for it and nobody waits on it (R8, D-59);
    // in the chat it sums up, in the turn that called for it (D-73, amended 7 Dec 2026): the reply's own when the reply
    // summarises first, else, queued after a reply and written by whichever server claims it, the chat's newest person's
    // message, the one that reply answered.
    async track(chatId, work) {
      const found = await summarised(chatId);
      const chat = found ? await records.chats.find(String(chatId), found.options) : null;
      const place = chat ? chatPlace(chat) : {};
      const who = { userId: null, botId: found?.place.botId ?? null, workspaceId: found?.place.workspaceId ?? null, work: "background" };
      const inTurn = meter.currentMeter()?.turnId ?? null;
      const asked = inTurn || !chat ? null : await records.turns.latestMessage(String(chatId), { role: "user" }, found.options);
      return meter.track({ ...who, ...place, turnId: inTurn ?? turnOf(asked?.id), purpose: "summary" }, work);
    }
  });
  // Background work, so a drain or a server shutting down waits for the check as for the reply that started it.
  const compactLater = (chatId) =>
    background(compaction.consider(chatId).catch((error) => console.error(`Compaction check failed: ${error?.message || error}`)));

  return Object.freeze({
    named,
    chatHistory,
    routineHistory,
    recentHistory,
    runs,
    claimReply,
    compaction,
    compactLater
  });
}
