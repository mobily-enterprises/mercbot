import { unsupportedClaims } from "@jskit-ai/agent/server";
import { wrapLanguageModel } from "ai";
import { currentWork, sendingFixedStart } from "@local/account/meter";
import { generateReply } from "./botAgent.js";
import { NO_THOUGHTS, keepsThoughts } from "./records/thoughtRepository.js";
import { createBotRequests } from "./botRequests.js";
import { createBotHistory } from "./botHistory.js";
import { createBotCards } from "./botCards.js";
import { createBotTurns } from "./botTurns.js";
import { createBotReplies } from "./botReplies.js";
import { chatPlace, openQuestion } from "./botPicks.js";
import { createBotChat } from "./botChat.js";
import { createBackgroundRuns } from "./backgroundRuns.js";
import { createConnectFollowUps } from "./connectFollowUps.js";
import { createHoldWarning } from "./holdWarning.js";
import { createChatSeats } from "./chatSeats.js";
import { createWorkPause } from "./workPause.js";
import { createJoiningIn } from "./joiningIn.js";
import { createDiscussions } from "./discussions.js";
import { createWorkStops } from "./workStops.js";
import { createMakingApps } from "./makingApps.js";
import { BUILDING_OUTPUT_TOKENS } from "./building.js";

/**
 * The final-reply check (jskit's unsupportedClaims), within the reply's turn and chat, recorded as what it is (D-73).
 * Its system text is jskit's, the same in every home, so its calls are routed together under a key of their own (D-274).
 * @param {import("./types.js").ChatModel} model
 * @param {import("@local/account/server/types").Meter} meter
 * @returns {(text: string, record: string) => Promise<string[]>}
 */
export const claimsCheckWith = (model, meter) => (text, record) =>
  meter.track({ purpose: "claims_check" }, () => sendingFixedStart("claims-check", () => unsupportedClaims({ model, reply: text, record })));

/**
 * The model a bot's reply runs on (D-274, D-73 amended 7 Dec 2026): every call on it is routed under a fixed start of its
 * own (`reply-aside`, its key from the call's own system text) unless it sends the shared start, which generateReply's
 * own wrapping routes and records as that (sendingSharedStart wins over this). So the calls beside the reply's own, the
 * engine's closing account of a reply that ended with nothing written and the report after an approval, never go out
 * with no key; nothing is recorded as sending the shared start that wasn't before.
 * @param {import("ai").LanguageModel} model
 */
export function replyModel(model) {
  // A path that names its own fixed start (a discussion's turn) keeps it.
  const aside = (call) => sendingFixedStart("reply-aside", call, { unlessNamed: true });
  return wrapLanguageModel({
    model,
    middleware: {
      wrapGenerate: ({ doGenerate }) => aside(doGenerate),
      wrapStream: ({ doStream }) => aside(doStream)
    }
  });
}

/**
 * The turns of the bots in chats (D-112, step 2's A): who speaks (R3), what each bot reads (D12, R5) and may use (R4),
 * its replies, cards, requests to other bots (O22), goals, routines, Apps tasks, connect follow-ups and the chats'
 * summaries, composed once for botsService.js. Every turn runs through the model's reader for its bot's seat and the
 * person it works for; background work runs as the person who set it up.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context (BotsFeature's systemScope)
 * @param {{ findById: (userId: string, options: object) => Promise<object | null> }} dependencies.profiles users.profiles
 * @param {import("@local/account/server/types").Account} dependencies.account mercbot.account: the home's Vault
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {import("./types.js").ChatModel} dependencies.model the chat model every bot call uses
 * @param {import("./types.js").Approvals} dependencies.approvals
 * @param {import("@local/account/server/types").Meter} dependencies.meter
 * @param {import("@local/computer/server/types").Computer} dependencies.computer
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {import("@local/integrations/server/types").Integrations} dependencies.integrations
 * @param {import("@local/files/server/types").Files} dependencies.files
 * @param {import("@local/apps/server/types").Apps} dependencies.apps
 * @param {object} dependencies.knowledge what each bot knows (botKnowledge.js): forTurn, toolsFor, stateLines
 * @param {import("./types.js").RoomsMemory} dependencies.roomsMemory each bot's rooms memory (roomsMemory.js, D-113):
 *   stateLines, noticedLater and what its tools read
 * @param {import("./types.js").CommonKnowledge} dependencies.commonKnowledge the home's common knowledge
 *   (commonKnowledge.js, D-113): its state lines
 * @param {import("./types.js").BotNotes} dependencies.botNotes each bot's notes (botNotes.js, D-305): its state lines
 * @param {{ get: (chatId: string, options: object) => Promise<{ chat: object }> }} dependencies.chats chatMembers: a chat
 *   as its page shows it, which the chat's answers carry
 * @param {{ add: (work: Promise<unknown>) => void, drain: (ms: number) => Promise<void> }} dependencies.background the
 *   service's background work (backgroundWork.js), which a stopping server waits for
 * @param {{ beforeMessage: Function, afterMessage: Function, choiceAnswered: Function }} dependencies.onboarding the welcome chat's steps (B)
 * @param {import("./types.js").HomeTones} dependencies.tones the home's tone, which each turn's state note says (D-276)
 * @param {Pick<import("@local/account/server/types").PersonCountries, "countryOf" | "saveCountry">} dependencies.countries each person's
 *   country, which each turn's state note says and set_preferences changes as them
 * @param {typeof generateReply} [dependencies.reply] one bot's reply
 * @param {((text: string, record: string) => Promise<string[]>) | null} [dependencies.checkClaims] the final-reply check
 * @param {{ record: (failure: object) => void }} dependencies.failures the server's record of unexpected failures
 *   (D-312), which a reply's failure goes to
 * @param {{ updateBot: Function, archiveBot: Function, unarchiveBot: Function, addKnowledge: Function } | undefined}
 *   dependencies.botChanges Classic's bot changes (botSettings.js, botArchive.js, botKnowledge.js), which a person's own
 *   turn's manage and its cards make as them (hireTools.js)
 * @param {((userId: string) => Promise<Array<{ id: string, slug: string, name: string }>>) | undefined} dependencies.homesOf
 *   the homes a person belongs to, which manage's go_to takes them to (placeTools.js)
 */
export function createChatTurns({
  records,
  systemContext,
  profiles,
  account,
  env,
  model,
  approvals,
  meter,
  computer,
  notices,
  integrations,
  files,
  apps,
  knowledge,
  roomsMemory,
  commonKnowledge,
  botNotes,
  chats,
  background,
  onboarding,
  tones,
  countries,
  reply = generateReply,
  checkClaims = reply === generateReply ? claimsCheckWith(model, meter) : null,
  failures,
  botChanges,
  homesOf
}) {
  // A reply's model calls that don't send the shared start are routed under a fixed start of their own (replyModel).
  const asideModel = model ? replyModel(model) : model;
  const seats = createChatSeats({ records, systemContext, notices });
  const workPause = createWorkPause({ records, apps, seats });
  const chatHistory = createBotHistory({
    records,
    systemContext,
    model,
    meter,
    notices,
    background: background.add
  });

  // Bots asking bots (O22): botRequests.js keeps each request and runs its steps.
  const requests = createBotRequests({
    records,
    systemContext,
    notices,
    meter,
    seats,
    claimReply: chatHistory.claimReply,
    runs: chatHistory.runs,
    // Late-bound, a cycle: the replies below work on requests, and a request's step replies through them.
    respond: (seat, options) => replies.respond(seat, options),
    background: background.add
  });

  // Goals and goal rounds (D-48, @jskit-ai/agent-runtime goals), one per bot in a chat (its chat_bots id, the runtime's
  // conversation), each for the person who opened it, in its home, through the model's reader.
  const goalSeat = async (goal) =>
    (await seats.backgroundSeat({ chatBotId: goal.conversation_id, homeId: goal.workspace_id, userId: goal.user_id }, "goal rounds"))?.seat ?? null;
  const goals = records.agent.createGoals({
    runs: chatHistory.runs,
    notices,
    // A goal waits while its bot's own question to the person is open (ask_with_options): its round finds no seat, so
    // the goal pauses, and the pick on the card resumes it (botReplies.js replyIn), as writing to the bot does.
    find: async (goal) => {
      const seat = await goalSeat(goal);
      return seat && !(await openQuestion(records.turns, seat, seats.readerOf(seat))) ? seat : null;
    },
    // Late-bound, a cycle: the replies below run goals, and a goal round replies through them, in its chat (D-73).
    respond: (seat, options) => meter.track(chatPlace(seat.chat), () => replies.respond(seat, { ...options, call: seats.readerOf(seat) })),
    // A goal round is its person's to stop (D-172).
    claim: (seat) => chatHistory.claimReply(seat, { stoppable: true }),
    record: (seat, { text, detail }) => seats.say(seat, [{ kind: "event", role: "system", body: { text, icon: "goal", detail } }], seats.readerOf(seat)),
    // Its "working" events name the seat's bot, as every working event does (seats.working).
    notify: (seat, event) => (event.type === "working"
      ? seats.working(seat, event.working, event.status, seats.readerOf(seat))
      : seats.tell(seat.chat_id, event, seats.readerOf(seat))),
    owner: (seat) => ({ workspace_id: seat.workspace_id, bot_id: seat.id, user_id: seat.user_id }),
    // What a job has spent on the model: this person's use of this bot in the goal's chat since the goal began (D-48,
    // amended 2026-12-12), its seat's chat; nothing once the seat is gone, as its round then stops.
    spent: async (goal) => {
      const home = String(goal.workspace_id);
      const seat = await records.chats.chatBot(String(goal.conversation_id), { context: systemContext("goal rounds").forWorkspace(home) });
      if (!seat) return 0;
      const [userId, botId, chatId] = [String(goal.user_id), String(goal.bot_id), String(seat.conversation_id)];
      const as = { context: systemContext("goal rounds").forWorkspaceUser(home, userId, { actorId: userId }) };
      return Number(await meter.spentSince({ workspaceId: home, userId, botId, chatId, since: goal.created_at }, as)) || 0;
    },
    track: (goal, run) =>
      meter.track({
        userId: String(goal.user_id), botId: String(goal.bot_id), workspaceId: String(goal.workspace_id), work: "background", purpose: "goal_round", turnId: null
      }, run),
    background: background.add
  });

  const cards = createBotCards({
    records,
    account,
    env,
    computer,
    integrations,
    requests,
    files,
    seats,
    chats,
    onboarding,
    // Late-bound, a cycle: a room's brief is answered through the replies below, which read the cards' turns.
    answerBrief: (chatId, brief, options) => replies.answerBrief(chatId, brief, options),
    apps,
    botChanges
  });
  // Each person's Making apps chat (the owner, 19 Dec 2026), where a home's main bot that is its Builder too makes apps:
  // Create an app opens it, and that bot hands an app asked for elsewhere there, to answer its own brief (late-bound, a
  // cycle: the replies below read the turns).
  const makingApps = createMakingApps({
    records,
    notices,
    systemContext,
    answerBrief: (chatId, brief, options) => replies.answerBrief(chatId, brief, options)
  });
  const turns = createBotTurns({
    records,
    knowledge,
    roomsMemory,
    commonKnowledge,
    botNotes,
    systemContext,
    profiles,
    account,
    env,
    model,
    meter,
    approvals,
    computer,
    integrations,
    files,
    apps,
    requests,
    cards,
    tones,
    countries,
    makingApps,
    // A person's own turn changes rooms through them, as the person (roomTools.js).
    chats,
    // …and bots (hireTools.js), takes them to their places and opens cards on their own pages (placeTools.js).
    botChanges,
    homesOf,
    notices
  });
  // The person's Stop on their bot's work in a chat (D-172): its replies, goal rounds, routines and Apps tasks there.
  const workStops = createWorkStops({ records, runs: chatHistory.runs, jobs: apps?.jobs ?? null, say: seats.say, goals });
  const replies = createBotReplies({
    records,
    systemContext,
    meter,
    computer,
    seats,
    chatHistory,
    background,
    requests,
    goals,
    turns,
    // The Builder making apps in its own one-to-one chat runs as "build" (D-59, `builds`: botReplies.js), unless it's
    // already background work; every other turn of it runs on the chat route as any bot's, so it shares the start (D-274).
    // A chat making an app gives each step more room to write (D-324, building.js).
    reply: (bot, timeline, tools, state, prompt, { builds = false, ...options }) => {
      const roomier = options.building ? { modelSettings: { ...options.modelSettings, maxOutputTokens: BUILDING_OUTPUT_TOKENS } } : {};
      const run = () => reply(bot, timeline, tools, state, prompt, { ...options, ...roomier, languageModel: asideModel });
      return builds && currentWork() === "chat" ? meter.track({ work: "build", purpose: "build" }, run) : run();
    },
    checkClaims,
    // Late-bound, a cycle: a follow-up replies through the replies, and a reply's end starts a waiting follow-up.
    followUps: () => connectFollowUps,
    notices,
    // Each bot's decision whether to reply to a message that doesn't call it, in a chat whose bots join in (D-115, D-129).
    joiningIn: createJoiningIn({ records, meter, model }),
    workStops,
    failures,
    // A bot's working folder in the chat, emptied as its job ends (D-184).
    work: { clear: (chatBotId) => files.shell.clearWork(chatBotId) },
    // Each step's reasoning, kept outside production only (D-178).
    thoughts: keepsThoughts(env) ? records.thoughts : NO_THOUGHTS
  });
  // Discuss (D-115): the bots of a chat talk a question over in rounds, each round from a person's press.
  const discussions = createDiscussions({
    records,
    systemContext,
    meter,
    env,
    seats,
    chatHistory,
    replies,
    background,
    notices
  });
  const connectFollowUps = createConnectFollowUps({
    records,
    systemContext,
    seats,
    turns,
    chatHistory,
    meter,
    background,
    runReply: replies.runReply,
    chats,
    notices
  });
  // A held computer's bot is told its hold ends soon (D-153, the computers' onHoldEnding), in a turn of its own.
  const holdWarning = createHoldWarning({ records, systemContext, seats, chatHistory, meter, runReply: replies.runReply });
  const runs = createBackgroundRuns({
    records, systemContext, meter, seats, jobs: apps?.jobs ?? null, watches: apps?.watches ?? null, respond: replies.respond
  });
  const chat = createBotChat({ records, model, integrations, goals, replies, seats, chats, onboarding, roomsMemory });

  /** A chat's newest summary, "" for none (templateDrafts.js). */
  async function summaryOf(chatId) {
    return (await chatHistory.compaction.current(String(chatId)))?.summary || "";
  }

  return Object.freeze({
    // The chat routes' turns (registerRoutes.js `bots.chat.*`).
    chat: Object.freeze({
      messages: chat.messages,
      findOlder: chat.findOlder,
      sendMessage: chat.sendMessage,
      reply: chat.reply,
      react: chat.react,
      answerChoice: cards.answerChoice,
      // A chat making an app asks, after each publish, whether the person is done making it (D-324).
      appPublished: makingApps.published,
      settleHandover: cards.settleHandover,
      settleSecureForm: cards.settleSecureForm,
      settleVaultCard: cards.settleVaultCard,
      connectFromCard: connectFollowUps.connectFromCard,
      declineConnectCard: connectFollowUps.declineCard,
      settleDraft: cards.settleDraft,
      recordVoiceCall: chat.recordVoiceCall,
      discuss: discussions.propose,
      startDiscussion: discussions.start,
      discussMore: discussions.nextRound,
      wrapUpDiscussion: discussions.wrapUp,
      cancelDiscussion: discussions.cancel,
      stopDiscussion: discussions.stop,
      // The person's Stop on their bots' work in the chat (D-172).
      stopWork: workStops.stop
    }),
    skillsFor: chat.skillsFor,
    answerOnce: chat.answerOnce,
    cancelRequest: cards.cancelRequest,
    // Create an app's chat when the home's Builder is its main bot (the owner, 19 Dec 2026).
    makingApps: makingApps.open,
    // The background loops' (botLoops.js).
    compaction: chatHistory.compaction,
    requests,
    goals,
    // Discussion rounds handed over between servers (discussions.js startCarryingOn).
    discussions: { startCarryingOn: discussions.startCarryingOn },
    startResumer: replies.startResumer,
    resumeStalled: replies.resumeStalled,
    handOverReplies: replies.handOverReplies,
    // A held computer's bot is told its hold ends soon (D-153, the computers' onHoldEnding).
    holdEnding: holdWarning.holdEnding,
    connectFollowUps,
    runRoutine: runs.runRoutine,
    runAppTask: runs.runAppTask,
    summaryOf,
    // The start every home's bots' requests share, which a warm-up sends (D-274).
    sharedStart: turns.sharedStart,
    // The routines and watches of some bots in chats paused, with a line in each chat (B's archive), and those of a
    // person who left the home (the bots service's homeChanged).
    pauseWork: workPause.pauseWork,
    pauseMadeBy: workPause.pauseMadeBy
  });
}
