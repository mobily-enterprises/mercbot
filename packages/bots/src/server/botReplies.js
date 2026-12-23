import { languageName } from "./botWriting.js";
import { toMessage } from "./botRows.js";
import { validTimeZone } from "./routineSchedule.js";
import { withoutPaths } from "./botAgent.js";
import { LEAKED_MARKUP, reportsActions, stoppedShort, toolRecord, withoutClosingWords, withoutMarkup } from "@jskit-ai/agent/server";
import { refusalOf } from "@local/account/meter";
import { settledWithin } from "./backgroundWork.js";
import { isModelFailure, loggedFailure } from "./modelFailures.js";
import { RUN_LEASE, RunTakenOver, givenUpError } from "./runLease.js";
import { failureEntry, failureRef } from "@local/account/failures";
import { createReplyHandover } from "./replyHandover.js";
import { mentionMarkers, peopleNamed, plainMentions, withMentions } from "./mentions.js";
import { addressedBots, addressedFor } from "./addressedBots.js";
import { briefAnswerer, mentionedNext, pastTalkLimit } from "./botTalk.js";
import { replyPrompt } from "./replyPrompts.js";
import { createStepLine, showOnRun } from "./stepLine.js";
import { CHECKS, CLAIM_CHECKS, CUT_CHECK, claimsFiles, FILES_CHECK, ONLY_WHAT_WAS_ASKED, turnAbout, withoutRepeat } from "./replyChecks.js";
import { createPickAnswers, meteredAs, newerThan, presentIn } from "./botPicks.js";
import { thinker } from "./records/thoughtRepository.js";
import { askCardFor, tellAsked, withoutOpenAsks } from "./askCards.js";
import { replaceShareCards } from "./fileTools.js";
import { takeSuggestions } from "./cardTools.js";
import { buildingUntil, isBuilding, makesApps } from "./building.js";
import { STALLED, stallsGoal } from "./goalStalls.js";

// A reply, a goal round, a follow-up or a held computer's warning turn claims its seat as its person's to stop (D-172).
const STOPPABLE = Object.freeze({ stoppable: true });

// What a goal round says when its server's stop cut it off before it did anything (D-19), in place of the agent loop's
// account, which only says the request again. Its goal carries on by itself on another server, so nobody is asked.
const INTERRUPTED = "I was interrupted by an update before I could finish this step. I'll carry on in a moment.";

/**
 * How a turn's failed model call ends (the agent loop's throwIf). Background work (a routine, a watch run, a task) that
 * fails before doing anything ends with its error, which its runner posts and counts; one that fails part-way still
 * ends with its account of what it did, and counts as failed all the same (`seen.failed`). Once this server is stopping
 * (D-19, `stopping`), a person's reply or a goal round ends with its error too, never the loop's account, which says
 * the request again when nothing was done: a reply is handed over (replyOnRun's handOverFailed), and a goal round that
 * did nothing says it was interrupted (`seen.interrupted`, INTERRUPTED). A connect follow-up's reply (`checkpoint`) is
 * handed over with its follow-up.
 * @param {{ routineRun: boolean, checkpointed: boolean, checkpoint: object | null, replyRun: object | null }} turn
 * @param {() => boolean} stopping
 */
function turnFailures({ routineRun, checkpointed, checkpoint, replyRun }, stopping) {
  const seen = { failed: false, interrupted: false };
  const throwIf = routineRun
    ? (_error, steps) => {
        seen.failed = true;
        return !steps.length;
      }
    : (_error, steps) => {
        if (!checkpointed || checkpoint || !stopping()) return false;
        seen.interrupted = !replyRun && !steps.length;
        return Boolean(replyRun) || seen.interrupted;
      };
  return { seen, throwIf };
}

/**
 * What a request's turn reads after the steps its earlier turns kept (O22): its next turn carries on from them as planned,
 * so it isn't told a server stopped (CHECKS.resumed), which a person's reply carried on from a stopped server is.
 */
const CARRYING_ON = "(You're carrying on with this request: pick up from where your steps stopped, without repeating what's done.)";

/**
 * A bot seated in a chat where it worked on hand-offs carries them while it's a member (O22), at the end of its state
 * note: its done ones from this chat alone, never another chat's (D-113), as botRequests.js threadFor gives them; "" for
 * a request's seat (not seated) or when there are none.
 */
const handOffsIn = (requests, seat, call) => (seat.chat_bot_id
  ? requests.threadFor({ conversationId: seat.chat_id, toBotId: seat.id }, call, "Your hand-off work in this chat before you joined:")
  : "");

/**
 * A turn's state note (botTurns.js currentState), ending with its seated bot's hand-offs in this chat (handOffsIn) when
 * the turn carries them (D-291, amended 2026-12-12): one that works on the chat's history, not a routine's or a watch's
 * run (its own last runs, D-57, D-60) nor a discussion's turn (it only talks, D-115).
 */
async function stateNote({ turns, requests, seat, history, stateOf, call }, carriesHandOffs) {
  const [current, handOffs] = await Promise.all([
    turns.currentState(seat, history, stateOf, call),
    carriesHandOffs ? handOffsIn(requests, seat, call) : ""
  ]);
  return handOffs ? `${current}\n${handOffs}` : current;
}

// Cards a person answers: only the one the bot worked for may (R4), and right after one is answered its bot speaks.
const CARD_KINDS = new Set(["choice", "handover", "draft", "secure_form", "connect"]);
/**
 * Whether a reply's cards wait on its computer's page as it is: a hand-over, or a web step's approval, whose step runs on
 * that page once the person says yes (D-187). Either keeps the computer awake (its hold), so the page isn't reloaded.
 */
const waitsOnPage = (after) => after.some((message) => message.kind === "handover" ||
  (message.kind === "choice" && message.body.purpose === "approval" && message.body.action?.id === "use_web_page"));
/** A message as posted for `asker`: a card (CARD_KINDS) is theirs to answer, unless it already names its person. */
const forThe = (asker) => (message) => (CARD_KINDS.has(message.kind)
  ? { ...message, body: { ...message.body, for: message.body.for ?? asker } }
  : message);
// A card's status once its person answered it.
const SETTLED = new Set(["done", "skipped", "submitted", "closed", "connected", "sent", "send", "discarded"]);

/** Messages read from storage as every route gives them to the page (toMessage): who said each, and never a reply's
 * transcript or what started it. */
const pageShaped = (rows) => rows.map(toMessage);

/** A reply's body field for the other chats its turn was shown (D-305), its own chat left out; none when there were none. */
function shownBody(chatsShown, chatId) {
  const shownChats = [...chatsShown].filter((id) => id !== String(chatId));
  return shownChats.length ? { shownChats } : {};
}

/**
 * @param {{ records: import("./types.js").BotRecords, say: Function, tell: Function, notices: import("@local/notices/server/types").Notices }} dependencies
 *   createBotReplies'
 */
function pausedHome({ records, say, tell, notices }) {
  /**
   * A paused home (D-73, R3): one line in the chat, from Mercbot, and nothing runs. Background work no one is waiting on
   * posts it once, not again until someone says something in the chat: Mercbot's own lines meanwhile (a task's title)
   * don't count, and only its last few lines after the chat's latest words are read.
   */
  async function pausedLine(seat, text, { human = false, call }) {
    if (!human) {
      const words = await records.turns.latestMessage(seat.chat_id, { notKind: "event" }, call);
      const since = { kind: "event", role: "system", ...newerThan(words?.id) };
      const lines = await records.turns.messages(seat.chat_id, since, { newestFirst: true, limit: PAUSED_LINES_READ }, call);
      if (lines.some((line) => line.body?.paused)) return [];
    }
    const line = await say(seat, [{ kind: "event", role: "system", body: { text, paused: true } }], call);
    await tell(seat.chat_id, { type: "messages" }, call);
    return line;
  }

  /**
   * The card for what one person has to do before the turn's work can run (meter.js refuseWork's `ask`, D-281), in
   * place of the paused line, unless their card for it is still open in the chat; that person's pages hear of it.
   */
  async function askLine(seat, ask, call) {
    const card = await askCardFor((ids) => records.chats.names(ids, call), ask);
    const fresh = await withoutOpenAsks(records.turns, seat.chat_id, [card], call);
    const posted = fresh.length ? await say(seat, fresh, call) : [];
    if (posted.length) await tell(seat.chat_id, { type: "messages" }, call);
    await tellAsked(notices, seat.chat_id, [card]);
    return posted;
  }

  /**
   * In a paused home the bot says why instead of replying: when it's paused before the turn starts, when the turn's work
   * is refused part-way (meter.js refuseWork), and for a task that can't run now (respond's `stopped`, D-134). A run ends
   * there unfailed, and a goal's rounds stop, as after any error; the person asks to carry on once it's resumed. Work
   * refused with an ask leaves its card instead of the line (D-281).
   */
  async function pausedTurn(seat, text, { human = false, goalTurn = false, checkpoint = null, onPaused = () => {}, call }, ask = null) {
    onPaused();
    if (checkpoint) await records.chats.withTransaction(call, (txOptions) => checkpoint.settle(txOptions, { failed: false }));
    const line = ask ? await askLine(seat, ask, call) : await pausedLine(seat, text, { human, call });
    if (goalTurn) throw new Error(text);
    return line;
  }
  return { pausedLine, pausedTurn };
}

/**
 * A reply was posted: the bot's job in the chat ends with it, unless its goal is still open, so its working
 * folder is emptied (D-184; the shell keeps it while one of its commands still runs, whose end brings a reply of its own).
 * @param {{ goals: import("./types.js").Goals, work: { clear: (chatBotId: string) => Promise<boolean> } }} parts
 * @param {{ id: string, chat_id: string, chat_bot_id?: string | null }} seat
 */
export async function jobEnded({ goals, work }, seat) {
  // An open goal (active, or paused until the person answers its card) goes on to another round: its files stay.
  if (!seat.chat_bot_id || (await goals.openGoal(seat.chat_bot_id))) return;
  await work.clear(String(seat.chat_bot_id))
    .catch((error) => console.warn(`Emptying bot ${seat.id}'s working folder in chat ${seat.chat_id} failed: ${error?.message}`));
}

/**
 * Lines and cards a turn posts before its reply is done ("I'll draw it now"), with the Vault's values blanked out of
 * their words (D-263, botTurns.js turnSecrets), and none when they can't be read; `posted` keeps their text. A person's
 * turn (`forPerson`) posts them only while its person can still open the chat (R4, chatSeats.js sayWhileOpen).
 */
async function postNow({ secrets, say, tell, posted, seats, forPerson }, seat, messages, call) {
  // Nothing to add (`post([])`): a card changed in place, a to-do ticked off (agent-runtime planning), only told to the
  // chat's pages, so the card moves as the bot works rather than with its reply.
  if (!messages.length) return tell(seat.chat_id, { type: "messages" }, call);
  const shown = await secrets.messages(messages);
  if (!shown.length) return;
  if (!forPerson) await say(seat, shown, call);
  else if (!(await seats.sayWhileOpen(seat, shown, call))) return;
  posted.push(...shown.map((message) => message.body.text));
  await tell(seat.chat_id, { type: "messages" }, call);
}

/**
 * A person's turn is theirs (R4): their reply, a connect follow-up's (`checkpoint`) and a round of their goal post only
 * where they can still open the chat (chatSeats.js droppedReply, postNow). Answers how one dropped settles its run, as a
 * posted one would: a reply's own run (`replyRun`), a connect follow-up's row first, so it isn't held until its lease
 * ends, and a round of their goal its seat's run; false once another server holds it. Null for any other turn.
 */
function droppedSettle({ human, goalTurn, checkpoint, replyRun, runs, seat }) {
  if (!(human && replyRun) && !goalTurn) return null;
  return async (txOptions) => {
    if (!human) {
      await runs.settle(seat.chat_bot_id, txOptions);
      return true;
    }
    if (checkpoint) await checkpoint.settle(txOptions, { failed: false });
    return replyRun.settle(txOptions);
  };
}

/**
 * Out of steps or time with the job not done: a reply carries on by itself in goal rounds (D-48), never waiting for the
 * person to say "carry on"; a goal round's own goal goes on, and the request reads its mentions as names (D-114). A goal
 * round thinking twice running without acting pauses its goal instead (D-325, goalStalls.js): answers whether it did.
 */
async function goalAfterReply({ goals, seat, history, checkpointed, goalTurn, unfinished, transcript, timeZone, language }) {
  if (unfinished && checkpointed && !(await goals.openGoal(seat.chat_bot_id))) {
    const asked = [...history].reverse().find((message) => message.role === "user" && message.kind === "text")?.body;
    const request = plainMentions(asked?.text, asked?.mentions, asked?.mentionedPeople) || "the person's request";
    await goals.openFor(seat, request, { timeZone, language });
    return false;
  }
  if (!stallsGoal({ goalTurn, unfinished, transcript, history, botId: seat.id })) return false;
  await goals.operationsFor(seat).update({ action: "pause" });
  return true;
}

/**
 * The bots' replies in chats (D-48, R3): to a person's message, after a card they answered, a scheduled routine and a
 * task from Apps, each one bot's own run in its chat (keyed by its chat_bots id), with its steps saved, checked against
 * what its tools did, and carried on after a server stops. Every turn reads and writes through the model's reader for
 * its seat and the person it works for (D12, R4).
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context
 * @param {import("@local/account/server/types").Meter} dependencies.meter
 * @param {import("@local/computer/server/types").Computer} dependencies.computer
 * @param {import("./chatSeats.js").ChatSeats} dependencies.seats
 * @param {import("./types.js").BotHistory} dependencies.chatHistory
 * @param {import("./types.js").BackgroundWork} dependencies.background
 * @param {import("./types.js").BotRequests} dependencies.requests
 * @param {import("./types.js").Goals} dependencies.goals
 * @param {import("./types.js").BotTurns} dependencies.turns
 * @param {typeof import("./botAgent.js").generateReply} dependencies.reply
 * @param {((text: string, record: string) => Promise<string[]>) | null} dependencies.checkClaims the final-reply check, or null
 * @param {() => { afterTurn: (chatBotId: string) => Promise<unknown> }} dependencies.followUps the connect follow-ups, once made
 * @param {ReturnType<typeof import("./joiningIn.js").createJoiningIn>} dependencies.joiningIn whether a bot the message
 *   doesn't call replies to it (D-115, D-129)
 * @param {import("@local/notices/server/types").Notices} dependencies.notices how a stopping server's handed-over
 *   replies are told to the other servers, and heard
 * @param {ReturnType<typeof import("./workStops.js").createWorkStops>} dependencies.workStops the person's Stop (D-172)
 * @param {{ keep: (seat: any, step: number, text: string) => Promise<void> }} dependencies.thoughts each step's reasoning (D-178)
 * @param {{ clear: (chatBotId: string) => Promise<boolean> }} [dependencies.work] the bot's working folder in the chat (D-184),
 *   emptied as its job ends
 * @param {{ record: (failure: object) => void }} dependencies.failures the server's record of unexpected failures
 *   (`fastify.failures`, D-312), which a reply's failure goes to under the reference its sorry names
 */
export function createBotReplies({
  records, systemContext, meter, computer, seats, chatHistory, background, requests, goals, turns, reply, checkClaims,
  followUps, joiningIn, notices, workStops, thoughts, work = { clear: async () => false }, failures
}) {
  const { say, tell, working } = seats;

  const { pausedLine, pausedTurn } = pausedHome({ records, say, tell, notices });

  async function respond(seat, options) {
    const paused = options.stopped || (await meter.pausedMessage(seat.workspace_id));
    if (paused) return pausedTurn(seat, paused, options);
    try {
      return await replyTurn(seat, options);
    } catch (error) {
      const refusal = refusalOf(error);
      if (!refusal) throw error;
      return pausedTurn(seat, refusal.notice, options, refusal.ask ?? null);
    }
  }

  /**
   * One bot's turn in one chat. `present` is who is in the chat, read once for the turns it decides; `followUp` a turn
   * of R3's follow-up round (another bot mentioned it: it may PASS); `briefOnly` a request's turn (O22), which reads no
   * chat history, only its brief (the prompt) and its own steps on the request (`steps`, kept by `save`). `discussion`
   * is a turn of a discussion (discussions.js, D-115): it only talks, with no tools and none of the checks that send a
   * reply back, answers no person's message, and may PASS; its message names the discussion and its round, and `signal` stops it.
   * `holdEnding` is a held computer's warning turn (D-153), the waiting hand-over's task: it has no ask_for_help, so its
   * computer's hold can't start over.
   */
  async function replyTurn(
    seat,
    {
      timeZone,
      language = "",
      prompt = "",
      routineRun = false,
      routine = null,
      recentOnly = false,
      appsVia = null,
      requestTurn = null,
      briefOnly = null,
      human = false,
      goalTurn = false,
      followUp = false,
      answersBot = null,
      present = null,
      checkpoint = null,
      discussion = null,
      replyRun = null,
      signal = null,
      holdEnding = "",
      resumes = 0,
      afterCard = false,
      call
    }
  ) {
    const posted = [];
    const dropping = droppedSettle({ human, goalTurn, checkpoint, replyRun, runs: chatHistory.runs, seat });
    const chatBots = present?.bots ?? await records.chats.bots(seat.chat_id, call);
    const members = chatBots.map((bot) => ({ id: String(bot.bot_id), name: bot.name }));
    const turn = requestTurn || { ...(seat.chat_bot_id ? await requests.openFor(seat, call) : {}), viaBot: false };
    // What a person writes while this reply works reaches it with its next tool result (D-48), when it's for this bot
    // (R3); heard.upTo is the newest message it has seen, so that one isn't answered again afterwards.
    const heard = { upTo: Infinity };
    const inbox = (human || goalTurn) && !routineRun && !requestTurn ? inboxOf(records, { seat, heard, present, chatBots, call }) : null;
    // A person's chat remembers the bot's other chats; a routine's or a request's run reads less (R5, D-113), and a
    // discussion's turn reads none of it, so the card's cap covers what it reads (D-115). Only the person's own turn
    // may ask to tell everyone in the home.
    const remembers = !routineRun && !briefOnly && !discussion;
    const secrets = turns.turnSecrets(call);
    const {
      run, builds, isBuilder, builder, leader, toolSwitches, template, knowledge: known, app, chatsShown, sharedStarts
    } = await turns.turnTools(seat, {
      timeZone,
      language,
      turn,
      remembers,
      // Offered in work another bot asked for too, so its start is the person's own turn's (D-274); refused there.
      tells: remembers && !appsVia,
      routineRun,
      routine,
      appsVia,
      inbox,
      handsOver: !holdEnding,
      // In the Builder's own chat, making apps (botTurns.js buildsApps): the person's own turn, or a round of their goal.
      personsTurn: (human || goalTurn) && !requestTurn && !discussion,
      present,
      // Goals for a bot in a chat (not a bot's request): only the person's own turn opens one; a goal round works on it.
      goalOperations: seat.chat_bot_id && !routineRun && !turn.viaBot && (human || goalTurn)
        ? goals.operationsFor(seat, { human, timeZone, language })
        : null,
      // A line the person should see before the reply is done, such as "I'll draw it now".
      post: (messages) => postNow({ secrets, say, tell, posted, seats, forPerson: Boolean(dropping) }, seat, messages, call),
      secrets
    }, call);
    // A command's reason on its step, blanked as its "Ran a command:" line in the chat is (D-155 amended 2026-12-20).
    const blank = async (why) => (await secrets.messages([{ kind: "event", body: { text: why } }]))[0]?.body.text || "";
    const line = createStepLine(showOnRun({ seats, runs: chatHistory.runs, seat, replyRun, routineRun, call }), { blank });
    const shownTools = line.wrap(run.tools);
    // A chat making an app keeps its whole history while the app is made (D-324, building.js): its building turn moves
    // its end on, never the reply to a card, so "Yes, we're done" ends it.
    const personsTurn = (human || goalTurn) && !requestTurn && !discussion;
    const makes = makesApps({ personsTurn, routineRun, afterCard, isBuilder, builds, chat: seat.chat });
    if (makes) await records.chats.markBuilding(seat.chat_id, buildingUntil(), call);
    const role = { builds, building: makes || isBuilding(seat.chat) };
    const bot = { ...seat, isBuilder, template, additions: seat.additions || "", knowledge: known, app };
    const { summary, history, summarisedUpTo = 0 } = briefOnly
      ? { summary: "", history: [] }
      : routine
        ? await chatHistory.routineHistory(seat, routine.id, call)
        : recentOnly ? await chatHistory.recentHistory(seat, call) : await chatHistory.chatHistory(seat, call, role);
    // Straight after an approval decision the bot only reports back; it doesn't act again. A discussion's turn only
    // talks too (D-115).
    const lastTurn = [...history].reverse().find((message) => message.kind !== "event");
    const decided =
      Boolean(discussion) ||
      (!prompt &&
        String(lastTurn?.authorBotId) === seat.id &&
        ((lastTurn?.kind === "choice" && lastTurn.body.purpose === "approval" && lastTurn.body.chosen) ||
          (lastTurn?.kind === "handover" && lastTurn.body.status === "skipped")));
    let replyText;
    let transcript;
    /**
     * A person's reply or a goal round saves its steps as each one finishes (D-48, as Claude Code
     * keeps its transcript). If this bot's reply in this chat was left part-way by a server that
     * stopped, and nothing newer was asked since, it carries on from its last saved step.
     */
    const checkpointed = Boolean(seat.chat_bot_id) && (human || goalTurn) && !routineRun && !requestTurn;
    const asked = Number([...history].reverse().find((message) => message.role === "user")?.id) || 0;
    heard.upTo = asked;
    // A person's reply read what its run had saved with its hold (replyRun.saved), just after its claim.
    const saved = checkpointed ? (replyRun ? replyRun.saved : await chatHistory.runs.saved(seat.chat_bot_id)) : null;
    // A routine's, an Apps task's or a request's run keeps its steps on its own row instead (D-59, O22): one its server
    // left part-way carries on from them on the server that took it over.
    const resumed = checkpoint
      ? checkpoint.steps
      : briefOnly
        ? briefOnly.steps || []
        : saved?.steps?.length && saved.input?.answers === asked && (saved.input?.prompt || "") === prompt ? saved.steps : [];
    const resumedNote = resumed.length ? (briefOnly ? CARRYING_ON : CHECKS.resumed) : "";
    // What carries a person's reply on if its server stops (D-48), kept on its run from before its first step: a reply
    // whose server stopped before any step finished is started over by another server, not lost. One that keeps its
    // steps on a row of its own (a connect follow-up's) is carried on from there, so nothing of it goes on the run.
    const onRun = checkpointed && !checkpoint && !briefOnly?.save;
    // How many times a server carried it on after its own stopped (replyHandover.js resumeRun), so the next take-over knows.
    const kept = { ...(holdEnding ? { holdEnding } : {}), ...(resumes ? { resumes } : {}) };
    const runInput = { prompt, human, goalTurn, timeZone, language, answers: asked, followUp, ...kept };
    // A person's reply keeps them through its hold on its run (runReply), which refuses once another server holds it; a
    // goal round's go on its run as before.
    const keepOnRun = (steps) => (replyRun ? replyRun.save(steps, runInput) : chatHistory.runs.save(seat.chat_bot_id, steps, runInput));
    if (onRun) {
      await keepOnRun(resumed).catch((error) => {
        if (error instanceof RunTakenOver) throw error;
        console.warn("Keeping a reply's start on its run failed; it's kept with its first step instead.", error);
      });
    }
    const onSteps = checkpoint
      ? (steps) => checkpoint.save([...resumed, ...steps])
      : briefOnly?.save
        ? (steps) => briefOnly.save([...resumed, ...steps])
        : onRun
          ? (steps) => keepOnRun([...resumed, ...steps])
          : keepNoSteps;
    // What stops the reply at its next step: its own run taken over (runReply), a follow-up's or a routine's lease, its
    // request's server stopping (`signal`, botRequests.js), a discussion's stop, and its person's Stop (D-172), on the
    // seat's run or a routine's or an Apps task's own row; a request's step and a discussion's turn have none.
    const stops = workStops.forTurn(seat, {
      stopAsked: checkpoint?.stopAsked ?? (checkpointed ? () => chatHistory.runs.stopAsked(seat.chat_bot_id) : null),
      ending: replyRun?.signal ?? checkpoint?.signal ?? signal ?? undefined,
      tools: shownTools
    });
    const failures = turnFailures({ routineRun, checkpointed, checkpoint, replyRun }, () => handover.handingOver());
    /**
     * Where a routine's run read each events feed up to (D-94) is kept only when the run went well, by the server still
     * holding it, before the run ends: a failed run, or one another server took over, reads the same events again.
     */
    const keepFeeds = async (options) => {
      const feeds = routine?.runId && !failures.seen.failed ? run.feeds() : null;
      if (feeds) await records.work.changeRoutineRun(routine, { feeds: { ...(routine.feeds || {}), ...feeds } }, options);
    };
    try {
      await line.start();
      const turnedOff = toolSwitches?.turnedOff || [];
      const stateOf = { timeZone, language, turnedOff, known, present, remembers, builder, leader, seen: chatsShown, summarisedUpTo };
      const note = { turns, requests, seat, history, stateOf: { ...stateOf, ...run.role }, call };
      const state = await stateNote(note, !routine && !discussion);
      const seen = await turns.withPictures(seat, history);
      const sofar = { kind: "text", role: "bot", authorBotId: seat.id, body: { text: "", transcript: resumed, ...(prompt ? { trigger: prompt } : {}) } };
      const onReasoning = thinker(thoughts, seat, bot.name); // what it thinks at each step, across its passes (D-178)
      let unfinished = "";
      // The engine's own account of a pass that stopped early (out of steps or time, or failed after
      // some work) already says where it got to; each check's pass below brings its own.
      let account = "";
      let [passed, cut] = [false, false];
      await stops.started();
      ({
        text: replyText,
        transcript,
        unfinished = "",
        account = "",
        passed = false,
        cut = false
      } = await reply(
        bot,
        resumed.length ? [...seen, sofar] : seen,
        decided ? {} : stops.tools,
        state,
        resumedNote || prompt,
        {
          summary,
          onSteps,
          followUp: followUp || Boolean(discussion?.mayPass),
          carriesOn: checkpointed,
          throwIf: failures.throwIf,
          signal: stops.signal ?? discussion?.signal,
          ...discussion?.model,
          onReasoning,
          sharedStarts,
          ...role
        }
      ));
      // A follow-up with nothing to add stays quiet (R3): nothing is posted, and nothing it made is shown.
      if (passed) return [];
      await line.writing();
      const goalTurnInput = { goals, seat, history, checkpointed, goalTurn, unfinished, transcript, timeZone, language };
      if (await goalAfterReply(goalTurnInput)) [replyText, transcript] = [STALLED, [...transcript, { role: "assistant", content: STALLED }]];
      // Its rounds carry it on, so no check sends it back for a second pass: one would start the job over beside its
      // goal, holding the chat so no round starts, often without its own steps (they're past the history's budget).
      const sendsBack = !decided && !(unfinished && checkpointed);
      // A reply carried on from a stopped server's steps keeps the note it read there, so it replays as it was (D-190).
      transcript = [...resumed, ...(resumedNote ? [{ role: "user", content: resumedNote }] : []), ...transcript];
      /**
       * A check sends the reply back once, carrying on from where it got to (D-48): the second pass
       * sees the first one's steps, so it neither redoes them nor says they didn't happen, and
       * the stored transcript keeps both.
       */
      const again = async (check) => {
        const steps = withoutClosingWords(transcript);
        const sofar = { kind: "text", role: "bot", authorBotId: seat.id, body: { text: replyText, transcript: steps, ...(prompt ? { trigger: prompt } : {}) } };
        const asked = `${check}\n\n${ONLY_WHAT_WAS_ASKED}`;
        const options = { summary, signal: stops.signal, onReasoning, sharedStarts, ...role };
        const next = await reply(bot, [...seen, sofar], stops.tools, state, asked, options);
        await line.writing();
        // The words the second pass read are kept where it read them, so the next turn replays it as it was (D-190).
        return { ...next, transcript: [...steps, { role: "user", content: asked }, ...next.transcript] };
      };
      // Cut off by the provider: written again, whole, once. Then each claim its tools don't back sends it back once.
      if (sendsBack && cut) ({ text: replyText, transcript, account = "" } = await again(CUT_CHECK));
      if (sendsBack) {
        const about = turnAbout(history.slice(-8), seat.id);
        for (const claimCheck of CLAIM_CHECKS) {
          const check = claimCheck(run, replyText, about);
          if (check) ({ text: replyText, transcript, account = "" } = await again(check));
        }
      }
      let carriedOn = false;
      const carryOn = async (check) => {
        carriedOn = true;
        ({ text: replyText, transcript } = await again(check));
      };
      // Raw model markup in the reply (a tool call written out as text, DeepSeek's own tokens)
      // means a malformed step: it carries on once, told that nothing in the markup ran (D-48).
      if (sendsBack && Object.keys(run.tools).length && LEAKED_MARKUP.test(replyText)) {
        await carryOn(CHECKS.markup);
      } else if (
        // A reply that stopped at "let me…" carries on once (D-47), for any bot with tools (D-48).
        // With a goal active, its next round carries on instead. The engine's own account of a reply
        // that stopped early is never sent back, nor one whose card (an approval) waits for the person.
        sendsBack &&
        Object.keys(run.tools).length &&
        !account && !run.showsCard() &&
        stoppedShort(replyText.trim()) &&
        (!seat.chat_bot_id || (await goals.openGoal(seat.chat_bot_id))?.status !== "active")
      ) {
        await carryOn(CHECKS.stoppedShort);
      }
      // A reply that says files are attached when no card will show sends them, or says plainly
      // what it couldn't find (D-48).
      if (sendsBack && run.tools.sendFiles && claimsFiles(replyText, run.showsCard()) && !(await run.fileCards()).length) {
        await carryOn(FILES_CHECK);
      }
      // The final-reply check (D-48): a reply that says it did something is compared with what its
      // tools did; a claim they don't support sends it back once to do it or say otherwise.
      if (sendsBack && !carriedOn && checkClaims && Object.keys(run.tools).length && reportsActions(replyText)) {
        const events = run.before.filter((message) => message.kind === "event").map((message) => message.body.detail || message.body.text);
        const unsupported = await checkClaims(replyText, toolRecord(transcript, events, "Mercbot"));
        if (unsupported.length) await carryOn(CHECKS.unsupported(unsupported));
      }
      // People never see raw markup or Mercbot's internal paths, whatever the second pass wrote.
      replyText = withoutPaths(withoutMarkup(replyText));
      // A line already posted (I'll draw it now) isn't said again at the top of the reply.
      replyText = withoutRepeat(replyText, posted);
      // A run with nothing new posts nothing; it still moves on in the feeds it read.
      if (run.quiet()) {
        await keepFeeds(call);
        return [];
      }
      await run.finish();
    } catch (error) {
      // Stopped by its person: whatever the stop ended with (the model call's abort, a tool's), it ends as stopped.
      if (!stops.stopped() && !failures.seen.interrupted) throw error;
      if (failures.seen.interrupted) [replyText, transcript] = [INTERRUPTED, [{ role: "assistant", content: INTERRUPTED }]];
    } finally {
      stops.end();
      await line.stop();
      await run.close();
    }
    // A Stop that came after its last model call still stops it: nothing it would have said is posted.
    if (stops.stopped()) return workStops.ended(seat, run, { checkpoint, replyRun, checkpointed, call });
    // No Vault value shows in its reply, cards or lines, whatever the bot read (D-263): read once for the turn (secrets).
    replyText = await secrets.text(replyText);
    const [before, after] = await Promise.all([secrets.messages(run.before), secrets.messages(run.after)]);
    // The card, the waiting state and the bot's open cards it replaces (D-187) are written together, so they agree (D-14).
    const handoverCard = after.find((message) => message.kind === "handover");
    // The replies it suggested (suggest_replies) are its text's, never a message of their own.
    const suggested = takeSuggestions(after);
    const answers = Math.max(asked, Number.isFinite(heard.upTo) ? heard.upTo : 0);
    // "@Name" for a bot of the chat is written as its mention (R3's follow-up round reads them).
    const body = withMentions({
      text: mentionMarkers(replyText, members),
      transcript,
      // A discussion's turn answers no person's message: one written meanwhile is still taken up after it (D-115).
      answers: discussion ? 0 : answers,
      ...(prompt ? { trigger: prompt } : {}),
      ...suggested,
      ...shownBody(chatsShown, seat.chat_id),
      ...(answersBot ? { answersBot: String(answersBot) } : {}),
      ...(routine ? { routine: String(routine.id) } : {}),
      ...(discussion ? { discussion: String(discussion.id), round: discussion.round } : {})
    }, members);
    // Cards are for the person the bot works for (R4): only they answer them. One for what refused work needs is for the
    // person the refusal named (D-281).
    const forAsker = forThe(await askerOf(records, seat, present, call));
    let dropped = null;
    const appended = await records.chats.withTransaction(call, async (txOptions) => {
      if (dropping && (dropped = await seats.droppedReply(seat, dropping, txOptions))) return dropped;
      await keepFeeds(txOptions);
      // A routine's or a task's run ends with its result, so only the server holding it posts it; a person's reply's run
      // gives up what would carry it on, as its reply is posted.
      const ending = checkpoint ? await checkpoint.settle(txOptions, { failed: failures.seen.failed }) : [];
      // A person's reply posts only while it still holds its run: one another server took over posts nothing.
      if (replyRun) {
        if (!(await replyRun.settle(txOptions))) throw new RunTakenOver(`Bot ${seat.id}'s reply in chat ${seat.chat_id}`);
      } else if (checkpointed) {
        await chatHistory.runs.settle(seat.chat_bot_id, txOptions);
      }
      if (handoverCard) {
        await records.messages.replaceCards(seat.chat_id, seat.id, { kind: "handover", bodyStatus: "pending" }, { status: "replaced" }, txOptions);
        if (seat.chat_bot_id) await records.chats.updateChatBot(seat.chat_bot_id, { waiting_task: handoverCard.body.task }, txOptions);
      }
      // A share card asks about its page once: its earlier cards for the same page close (pageOnCard).
      await replaceShareCards(records.messages, seat, after, txOptions);
      // An ask card whose person's card for it is still open in the chat isn't posted again (D-281).
      const cards = await withoutOpenAsks(records.turns, seat.chat_id, after, txOptions);
      return say(seat, [
        ...before,
        ...(replyText ? [{ kind: "text", role: "bot", body }] : []),
        ...cards.map(forAsker),
        ...await secrets.messages(ending)
      ], txOptions);
    });
    if (dropped) return dropped;
    await tellAsked(notices, seat.chat_id, after);
    // The computer is the chat's (D-197), as its card's answer lets it sleep again (botCards.js).
    if (waitsOnPage(after) && seat.chat_bot_id) {
      computer
        .hold(String(seat.chat_id), true)
        .catch((error) => console.warn("Holding the bot's computer awake for its card failed.", error));
    }
    // A chat making an app is never summarised while it is (D-324); its building turn moves its end on as it ends too.
    if (makes) await records.chats.markBuilding(seat.chat_id, buildingUntil(), call);
    if (!role.building) chatHistory.compactLater(seat.chat_id);
    await jobEnded({ goals, work }, seat);
    // What it said in a public chat is for its memory, and its chat's other bots' (D-113). A discussion's turn asks for
    // no refresh: the next one another message asks for reads what it said (D-115).
    if (!discussion) turns.remembered(seat);
    return appended;
  }

  /**
   * The chat's bots answer (R3): those the latest message is for, each its own run in order, then one follow-up round
   * for the bots another bot mentioned (PASS stays quiet). A people-only chat makes no model call. A page that lost its
   * server mid-reply asks again (D-19): bots that already answered aren't asked twice (after a card, since the card and
   * the page's last message), and with none left to answer, what was said since the page's last message is the answer.
   * A bot still busy with an earlier reply in the chat answers once it's free (runReply's answerWaiting), so a request
   * that only found bots busy is told it's pending. With several people and the chat's "Bots join in when useful" on,
   * every live bot reads the message, and one it doesn't call first decides whether to reply (joiningIn.js, D-129), in
   * the background work the request starts. The page sets only these four: a turn's prompt is the server's own.
   * @param {string} chatId
   * @param {{ timeZone?: string, language?: string, afterMessageId?: string | number, afterCard?: boolean }} input
   * @param {import("./types.js").CallOptions} options the person's request
   * @returns {Promise<{ messages: object[] } | { pending: true }>}
   */
  async function replyIn(chatId, { timeZone, language, afterMessageId, afterCard = false }, options, known = null) {
    const chat = known ?? await records.chats.get(String(chatId), options);
    const present = await presentIn(records, chat.id, chat.bots_join_in, options);
    const after = Number(afterMessageId) || 0;
    const since = async () => ({ messages: after > 0 ? pageShaped(await records.messages.messagesAfter(chat.id, after, options)) : [] });
    if (!present.bots.some((bot) => !bot.archived_at)) return since();
    const { bots, asked, askerId, cardId } = await whoSpeaks(records.turns, chat.id, { afterCard }, present, options);
    if (!bots.length || !askerId) return since();
    // The pick on a card is the person's reply: a goal its bot paused while the card was open carries on after it.
    if (cardId) await goals.resume(bots.map((bot) => bot.chat_bot_id));
    const busy = new Set();
    const job = (async () => {
      const since = cardId ? Math.max(cardId, after) : asked - 1;
      const done = await answeredBy(records.turns, chat.id, asked, bots.map((bot) => bot.bot_id), options, since);
      const speaking = bots.filter((bot) => !done.has(String(bot.bot_id)));
      if (!speaking.length) return null;
      return speakInTurn(chat, speaking, { timeZone, language, afterCard: Boolean(cardId), asked }, askerId, present, { busy });
    })();
    background.add(job);
    const settled = await settledWithin(job, REPLY_WAIT_MS);
    if (settled === null) return since();
    return settled && (settled.length || !busy.size) ? { messages: settled } : { pending: true };
  }

  /**
   * The bots speak one after another, then the bots they mentioned answer them in the chat, round after round (R3),
   * until none is mentioned or the bot-to-bot limit stops them. A paused home's line stops them all (D-73). Answers what
   * they posted; a bot whose run in the chat was still going is added to `busy`. A message that arrived while the bot
   * was busy is named, as answerWaiting names it. An entry with `botAsked` answers that bot (its mention, or a brief).
   */
  async function speakInTurn(chat, speaking, input, askerId, present, { followUp = false, busy = new Set() } = {}) {
    const posted = [];
    for (const entry of speaking) {
      const seat = await seats.seatIn(chat.id, entry.bot_id, askerId, inHome(systemContext, chat));
      if (!seat?.chat_bot_id) continue;
      const call = seats.readerOf(seat);
      if (entry.botAsked && await pastTalkLimit({ turns: records.turns, seats }, seat, entry.botAsked, present.bots, posted)) continue;
      if (!(await chatHistory.claimReply(seat, STOPPABLE))) {
        busy.add(String(entry.bot_id));
        continue;
      }
      const waiting = input.afterCard || followUp ? "" : await arrivedWhileBusy(records.turns, seat, input.asked, call);
      const asked = { followUp, botAsked: entry.botAsked ?? null, brief: Boolean(entry.brief), mayPass: Boolean(entry.mayPass) };
      const out = await meter.track(meteredAs(seat, { asked: input.asked }), () =>
        handover.runReply(seat, { ...input, ...asked, ...(waiting ? { waiting } : {}) }, call, null, present));
      posted.push(...out.messages);
      // A paused home starts nothing more, and nor does the person's Stop (D-172): the bots after it don't start.
      if (out.paused || out.stopped) return posted;
    }
    // The bots just mentioned by another bot answer it here, each once a round (PASS stays quiet).
    const next = mentionedNext(posted, present.bots);
    if (next.length) posted.push(...await speakInTurn(chat, next, { ...input, afterCard: false }, askerId, present, { followUp: true }));
    return posted;
  }

  const answerBrief = briefAnswerer({ records, background, speak: speakInTurn });

  // A person's replies, kept while they run so a stop hands them over, and carried on after a server stops (D-48, D-19).
  const handover = createReplyHandover({ records, systemContext, seats, chatHistory, background, meter, notices, meteredAs, replyOnRun });
  const answerPicked = createPickAnswers({ records, seats, chatHistory, goals, meter, handover });

  /**
   * One bot's reply in its chat, its run already claimed (claimReply). Tells the chat it's working, posts what it said
   * or a sorry, frees the run, then takes up a message for it that arrived meanwhile and lets a goal or a follow-up
   * carry on. Answers what it posted, whether the home was paused and whether its person stopped it (D-172).
   * @param {import("./types.js").RunCheckpoint | null} [held] a connect follow-up's run (connectFollowUps.js), which
   *   ends with the reply's result, so only the server holding it posts it
   * @param {object | null} [present]
   * @param {{ stopped?: boolean, keep?: object, own?: object }} [handing] how its server's stop reaches it (runReply)
   */
  async function replyOnRun(seat, input, call, held = null, present = null, handing = {}) {
    const { own, lease, replyRun, handOverFailed } = await handover.holdRun(seat, held, handing);
    // The person's message it answers: a carried-on reply's is on its run (resume.answers).
    const asks = Number(input.asked ?? input.resume?.answers) || 0;
    let answered = asks;
    const resumes = takeOvers(input, held ? null : replyRun.saved?.input, asks);
    // Whether this server still holds the follow-up it runs: one another server took over is that server's to end.
    let mine = true;
    let [paused, stopped] = [false, false];
    try {
      const timeZone = validTimeZone(input.timeZone) ? input.timeZone : "UTC";
      if (!held && !input.resume && !replyRun.saved?.input) await keepStart(replyRun, input, { timeZone, asks });
      // A bot the message doesn't call decides first (D-129): a pass ends here, unseen, and the bot is free as after a reply.
      if (input.mayPass && !(await joiningIn.replies(seat, input.asked, present.bots))) return { messages: [], paused };
      let appended;
      try {
        await working(seat, true, null, call);
        // A run its servers stopped RUN_LEASE.attempts times while it ran (the start, then each take-over) ends here.
        if (held?.givenUp || resumes + 1 > RUN_LEASE.attempts) throw givenUpError();
        const prompt = replyPrompt(input);
        // A reply carried on after its server stopped keeps the settings it started with (D-48).
        appended = input.resume
          ? await respond(seat, {
            timeZone: input.resume.timeZone || timeZone,
            language: input.resume.language || "",
            prompt,
            human: true,
            followUp: Boolean(input.resume.followUp),
            holdEnding: input.resume.holdEnding || "",
            resumes,
            replyRun,
            call
          })
          : await respond(seat, {
            timeZone,
            language: languageName(input.language),
            prompt,
            human: true,
            followUp: Boolean(input.followUp || input.mayPass),
            answersBot: input.botAsked?.id ?? null,
            afterCard: Boolean(input.afterCard),
            present,
            checkpoint: held,
            holdEnding: input.holdEnding || "",
            resumes,
            replyRun,
            call
          });
        paused = appended.some((message) => message.kind === "event" && message.body?.paused);
        stopped = appended.some((message) => message.kind === "event" && message.body?.stopped);
        // A follow-up that posted ended with its post; one with nothing new ends here.
        if (held && !appended.length) mine = Boolean(await held.end({ failed: false }, call));
      } catch (caught) {
        // A reply that failed once this server is stopping is handed over, not apologised for (D-19).
        const error = !held && !(caught instanceof RunTakenOver) ? (await handOverFailed()) ?? caught : caught;
        if (error instanceof RunTakenOver) {
          // Stopped for its lease (keepLease said why), or another server holds it: nothing is posted here.
          if (!held?.signal?.aborted && !lease.signal.aborted) console.warn(error.message);
          mine = false;
          appended = [];
        } else {
          const failed = replyFailure(seat, error, asks, failures);
          appended = await records.chats.withTransaction(call, async (txOptions) => {
            if (held) mine = Boolean(await held.end({ failed: true }, txOptions));
            // Its run gives up its steps as the sorry is posted, as a reply's does, while the reply still holds it.
            else mine = await own.settle(txOptions);
            return mine ? say(seat, [failed.sorry], txOptions) : [];
          });
          if (appended.length) failed.record();
        }
      }
      if (!mine) return { messages: [], paused };
      if (appended.length) await tell(seat.chat_id, { type: "messages" }, call);
      await working(seat, false, null, call);
      answered = Math.max(answered, ...appended.map((message) => Number(message.body?.answers) || 0));
      return { messages: appended, paused, stopped };
    } finally {
      lease.stop();
      // A follow-up taken over leaves the chat's reply to the server that took it over, and a run another server took
      // over is that server's to free.
      if (mine) {
        await own
          .release()
          .catch((error) => console.warn("Releasing a bot's run in a chat failed; its lease runs out instead.", error));
      }
      // A stopping server starts nothing more here: what's left is the server's that carries the reply on. Nor does a
      // reply its person stopped: a message that came meanwhile, a goal or a follow-up waits for them to ask again.
      if (!paused && !stopped && !handover.handingOver()) {
        // A message for this bot that arrived while this reply ran gets its own reply now, whether or not a page is still
        // waiting for it.
        background.add(answerWaiting(seat, input, answered, call));
        // A pick on the question card this reply asked, made while it was still finishing, found it busy: answered now.
        background.add(answerPicked(seat, input, call));
        // Once the bot is free in this chat, an open goal carries on in another round (D-48), and a connect follow-up
        // that waited for this reply starts.
        background.add(goals.afterTurn(seat.chat_bot_id));
        background.add(followUps().afterTurn(seat.chat_bot_id));
      }
    }
  }

  /** The latest person's message for this bot that it hasn't answered, answered now (R3: only messages for it count). */
  async function answerWaiting(seat, input, answered, call) {
    if (input.followUp) return;
    const latest = await records.turns.latestMessage(seat.chat_id, { role: "user", kind: "text", ...newerThan(answered) }, call);
    if (!latest) return;
    const present = await presentIn(records, seat.chat_id, seat.chat?.bots_join_in, call);
    const entry = (await addressedFor(records.turns, seat.chat_id, latest, present, call)).find((bot) => String(bot.bot_id) === seat.id);
    if (!entry) return;
    if ((await answeredBy(records.turns, seat.chat_id, Number(latest.id), [seat.id], call)).size) return;
    // A chat or bot archived meanwhile (D-101, D-108) leaves it unanswered: nothing runs where nobody may write.
    const fresh = await seats.seatIn(seat.chat_id, seat.id, String(latest.authorUserId), call);
    if (!fresh?.chat_bot_id || fresh.chat.archived_at || fresh.archived_at) return;
    if (!(await chatHistory.claimReply(fresh, STOPPABLE))) return;
    // The waiting message is what it answers, not the connected app it followed up (connectFollowUps.js) nor a card.
    // A new reply: after a carried-on one it keeps that one's settings, but none of its take-overs.
    const resume = input.resume ? { resume: { ...input.resume, resumes: 0 } } : {};
    const turn = { ...input, ...resume, connected: null, afterCard: false, waiting: waitingWords(latest), asked: Number(latest.id) };
    const reply = () => handover.runReply(fresh, { ...turn, mayPass: Boolean(entry.mayPass) }, seats.readerOf(fresh), null, present);
    await meter.track(meteredAs(fresh, { asked: latest.id }), reply);
  }

  /** A bot freed by a discussion (D-115) answers a message for it newer than `since`, as after a reply of its own. */
  const takeUpWaiting = (seat, since, input, call) => background.add(answerWaiting(seat, input, Number(since) || 0, call));

  return Object.freeze({
    respond,
    pausedLine,
    replyIn,
    answerBrief,
    runReply: handover.runReply,
    takeUpWaiting,
    resumeStalled: handover.resumeStalled,
    startResumer: handover.startResumer,
    handOverReplies: handover.handOverReplies
  });
}

// A reply runs on the server as background work: the request waits up to 20 seconds for it, and a longer one
// finishes on its own and tells the page through the bot events. One reply per bot in a chat is claimed in
// agent_runs, so a retried request or another page doesn't start a second one; a reply whose server stopped beating
// for a minute is taken over by the next request (D-15, D-19). Every reply ends with a message.
const REPLY_WAIT_MS = 20000;

// How many of Mercbot's lines after the chat's latest words a paused home's check reads: a run posts one or two.
const PAUSED_LINES_READ = 10;

/** A waiting message's words, as the prompt that names it quotes them, the people it mentions by name (D-114). */
const waitingWords = (message) => peopleNamed(message.body.text, message.body.mentionedPeople).slice(0, 1500);

/**
 * Who speaks now (R3), for the chat's latest person's message or, after a card was answered, for that card's bot: the
 * chat's latest card from a bot, whatever its bot said after it (such as "Tap what fits"). Answers the bots in order
 * (addressedBots: one marked `mayPass` decides first), the message they answer (its id, 0 for none), the person they
 * work for, and after a card, the card's id.
 */
async function whoSpeaks(turns, chatId, { afterCard = false }, present, call) {
  const latestText = await turns.latestMessage(chatId, { role: "user", kind: "text" }, call);
  if (afterCard) {
    const card = await turns.latestMessage(chatId, { role: "bot", kinds: [...CARD_KINDS] }, call);
    const settled = card && (card.body?.chosen || SETTLED.has(card.body?.status));
    const bot = settled ? present.bots.find((entry) => String(entry.bot_id) === String(card.authorBotId) && !entry.archived_at) : null;
    if (bot) {
      const askerId = String(card.body?.for?.id || latestText?.authorUserId || "");
      return { bots: [bot], asked: Number(latestText?.id) || 0, askerId, cardId: Number(card.id) };
    }
  }
  if (!latestText) return { bots: [], asked: 0, askerId: null, cardId: 0 };
  const asked = Number(latestText.id);
  return { bots: await addressedFor(turns, chatId, latestText, present, call), asked, askerId: String(latestText.authorUserId), cardId: 0 };
}

/**
 * The bots of `botIds` that already answered the person's message `asked` (body.answers, the newest person's message
 * a reply read): one that started before a message arrived mid-reply didn't, so that message still gets its reply.
 * One read, however many bots speak: those bots' replies since `since` that saw it, never the other bots'.
 */
async function answeredBy(turns, chatId, asked, botIds, call, since = asked - 1) {
  if (!asked || !botIds.length) return new Set();
  const filters = { role: "bot", kind: "text", authorBotIds: botIds.map(String), ...newerThan(since), answersFrom: asked };
  return new Set((await turns.messages(chatId, filters, {}, call)).map((reply) => String(reply.authorBotId)));
}

/**
 * The words of the person's message `asked` when this bot posted a reply after it that didn't answer it (the reply
 * read the chat before it arrived; answeredBy left it to answer), for the prompt that names it; "" otherwise.
 */
async function arrivedWhileBusy(turns, seat, asked, call) {
  if (!asked) return "";
  const since = await turns.latestMessage(seat.chat_id, { role: "bot", kind: "text", authorBotId: seat.id, ...newerThan(asked) }, call);
  if (!since || Number(since.body.answers) >= asked) return "";
  const [message] = await turns.messages(seat.chat_id, { role: "user", kind: "text", ...newerThan(asked - 1) }, { limit: 1 }, call);
  return message ? waitingWords(message) : "";
}

/** The bots' system context in a chat's home, to find a seat before its reader exists. */
const inHome = (systemContext, chat) =>
  ({ context: systemContext("a bot's seat in a chat is read to start its turn").forWorkspace(String(chat.workspace_id)) });

/**
 * The person a turn works for, `{ id, name }`, named as the chat's people were read for the turn (`present`), else read:
 * ids compared as strings, whichever read gave each, and the card's id a string, as mayAnswerCard compares it.
 */
async function askerOf(records, seat, present, call) {
  const id = String(seat.user_id);
  const name = present?.people.find((person) => String(person.user_id) === id)?.name
    ?? (await records.chats.names([id], call)).get(id);
  return { id, name: name || "the person" };
}

/**
 * What a person writes while a reply works, for this bot (R3), as its next tool result brings it (D-48): the messages
 * newer than `heard.upTo`, which moves on to the newest read, so none is answered again afterwards.
 */
function inboxOf(records, { seat, heard, present, chatBots, call }) {
  return async () => {
    if (!Number.isFinite(heard.upTo)) return [];
    const fresh = await records.turns.messages(seat.chat_id, { role: "user", kind: "text", ...newerThan(heard.upTo) }, {}, call);
    if (!fresh.length) return [];
    heard.upTo = Number(fresh.at(-1).id);
    const people = present?.people ?? await records.chats.people(seat.chat_id, call);
    return fresh
      .filter((message) => addressedBots(message, { people, bots: chatBots }).some((bot) => String(bot.bot_id) === seat.id))
      .map((message) => peopleNamed(message.body.text, message.body.mentionedPeople).slice(0, 2000));
  };
}

/**
 * A reply's failure (D-312): logged under a new reference, which its sorry names, and recorded (`record`) once the sorry
 * is posted. A model call's error carries the person's words, so only its account (modelFailure) is kept, no stack; the
 * log line's words are scrubbed as the failure's record is (loggedFailure).
 * @param {object} seat
 * @param {any} error
 * @param {number} asks the person's message it answers
 * @param {{ record: (failure: object) => void }} failures the server's record of unexpected failures
 */
function replyFailure(seat, error, asks, failures) {
  const ref = failureRef();
  const fromModel = isModelFailure(error);
  const why = loggedFailure(error);
  console.error(`Bot ${seat.id}'s reply failed (Ref ${ref}): ${why}`);
  const text = "Sorry, something went wrong on my side and I couldn't finish that. Ask me again and I'll pick it up from where things are. " +
    `If it keeps happening, mention Ref ${ref}.`;
  const entry = { ref, source: "server", code: String(error?.code || ""), message: why, stack: fromModel ? "" : String(error?.stack || "") };
  return {
    sorry: { kind: "text", role: "bot", body: { text, ref, answers: asks } },
    record: () => failures.record(failureEntry({ ...entry, route: "bot reply", userId: seat.user_id, homeId: seat.workspace_id }))
  };
}

/**
 * How many times a person's reply was carried on after its server stopped (its run's `input.resumes`). The resumer
 * counted its own take-over (replyHandover.js resumeRun, `resume.resumes`); a page's ask claims a run gone stale too
 * (claimReply), and counts one more on what that run had saved (`left`) when it was a reply to the same message.
 * @param {object} input
 * @param {{ human?: boolean, answers?: number, resumes?: number } | null | undefined} left
 * @param {number} asks the person's message it answers
 */
function takeOvers(input, left, asks) {
  if (input.resume) return Number(input.resume.resumes) || 0;
  return left?.human && Number(left.answers) === asks ? (Number(left.resumes) || 0) + 1 : 0;
}

/**
 * A person's new reply's start, on its run from its first moment (replyOnRun), as replyTurn keeps it (runInput): a server
 * that stops while the turn is still being set up (its join-in decision, its tools, the chat read) leaves a reply the
 * resumer carries on (replyHandover.js), never a claimed run no server takes up and no word. replyTurn keeps its own
 * once it has read the chat; a failure here leaves it to that.
 * @param {{ save: (steps: object[], input: object) => Promise<void> }} replyRun
 * @param {object} input
 * @param {{ timeZone: string, asks: number }} start
 */
async function keepStart(replyRun, input, { timeZone, asks }) {
  const start = {
    prompt: replyPrompt(input),
    human: true,
    goalTurn: false,
    timeZone,
    language: languageName(input.language),
    answers: asks,
    followUp: Boolean(input.followUp || input.mayPass),
    ...(input.holdEnding ? { holdEnding: input.holdEnding } : {})
  };
  await replyRun.save([], start).catch((error) => console.warn(`Keeping a reply's start on its run failed; its turn keeps it instead (${error?.message || error}).`));
}

/** A reply that isn't checkpointed keeps none of its steps along the way. */
async function keepNoSteps() {}

/** Helpers the tests reach directly. */
export const __testables = Object.freeze({ askerOf });
