import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { startWakeLoop } from "@local/notices/server/wakeLoop";
import { resolveActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { settledWithin } from "./backgroundWork.js";
import { OPEN_REQUESTS } from "./records/workRepository.js";
import { HAND_OVER_MS, RunTakenOver, tellHandedOver } from "./runLease.js";
import { chatPlace } from "./botPicks.js";
import { askedSeat } from "./chatSeats.js";

// Bots asking bots (D-46, O22). A bot in a chat sends another bot of the home a brief for the person it works for.
// The asked bot works on the brief alone, with its own steps on the request: it never reads the asking chat. What it
// posts, its cards and its answer go to the asking chat, under the asking chat's openers (D12, D13), but it works from
// outside that chat: it never joins it, has no seat there and no computer, which is the chat's leader's alone (D-197).
// Its answer comes back to the asking bot, which carries on. One card in the asking chat shows the request. Every next
// step is claimed through the database with a lease, so another server carries on if one stops (D-15). message_bot
// hand-offs are requests of kind "pass": the asked bot answers the person itself, in the asking chat.
//
// A message from a bot is never the person's own request: the turns run here are marked viaBot, so every action that
// needs approval asks the person (botTools attempt()).
export const REQUEST_LIMITS = {
  depth: 1, // Passed on at most twice: A asks B (depth 0), B asks C (depth 1), and no further.
  questions: 3,
  turns: 8,
  leaseSeconds: 120,
  retryMs: 5000,
  resumeMs: 3000, // After the person answered an approval card, before the asked bot carries on.
  nextTurnMs: 1000 // Before the asked bot's next turn, when a turn ended without an answer.
};

const isOpen = (request) => OPEN_REQUESTS.includes(request.status);
// The most of a pass's posted reply its request keeps as what it ended with.
const PASS_REPLY_CHARS = 4000;
// A hand-off's thread (O22): at most this many earlier hand-offs, each brief and answer clipped, the whole at most
// `chars` long, the oldest dropped first.
const THREAD_LIMITS = Object.freeze({ requests: 5, briefChars: 1200, answerChars: 1500, chars: 8000 });
const THREAD_HEADING = "Your earlier work from this chat, newest first:";

/**
 * The thread a bot carries of its earlier hand-offs from one chat: `heading`, then each request given (newest first) as
 * its kind, brief and what it ended with, clipped; "" when there are none. Requests past the limits, the oldest first,
 * are left out.
 * @param {{ kind: string, brief: string, answer?: string | null }[]} requests done, newest first
 * @param {string} [heading]
 */
export function threadText(requests, heading = THREAD_HEADING) {
  let text = "";
  for (const { kind, brief, answer } of requests.slice(0, THREAD_LIMITS.requests)) {
    const ended = answer ? ` You ended with: "${answer.slice(0, THREAD_LIMITS.answerChars)}"` : "";
    const next = `${text || heading}\n- You were asked (${kind}): "${brief.slice(0, THREAD_LIMITS.briefChars)}".${ended}`;
    if (next.length > THREAD_LIMITS.chars) break;
    text = next;
  }
  return text;
}

/** What the step of a request the person cancelled stops with (cancel), told apart from a hand-over (RunTakenOver). */
class RequestCancelled extends Error {
  /** @param {string} id the request's */
  constructor(id) {
    super(`Bot request ${id} was cancelled by the person it's for, so its step stopped.`);
    this.name = "RequestCancelled";
  }
}

/** @typedef {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} CallOptions */

/**
 * Bots asking bots. Requests are records ({ id, ...fields }, camelCase); a turn's bot in its chat is a seat
 * (chatSeats.js). Every call takes the call's options last: a turn's reader, or a job context in the request's home
 * for its person for a step.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context (BotsFeature's systemScope)
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {import("@local/account/server/types").Meter} dependencies.meter
 * @param {import("./chatSeats.js").ChatSeats} dependencies.seats
 * @param {(seat: object, options: object) => Promise<object[]>} dependencies.respond runs one turn in a chat
 * @param {(seat: object) => Promise<boolean>} dependencies.claimReply
 * @param {import("@jskit-ai/agent-runtime/server/types").AgentRuns} dependencies.runs
 * @param {(work: Promise<unknown>) => void} dependencies.background
 */
export function createBotRequests({
  records,
  systemContext,
  notices,
  meter,
  seats,
  respond,
  claimReply,
  runs,
  background
}) {
  const { work, directory } = records;
  // Set once this server is stopping: it claims no more steps, and the step in progress (`stepping`) is handed over.
  let handingOver = false;
  /** @type {AbortController | null} */
  let stepping = null;
  // The request whose step `stepping` runs, while a Cancel stops it (it was open when it started), else null.
  let steppingId = null;
  let handed = 0;
  const wake = () => notices.publish("bots-requests", "all", {}).catch((error) => console.warn("Waking the bot requests loop failed; it picks the request up on its next poll.", error));
  const look = (bot) => ({ id: String(bot.id), name: bot.name, color: bot.color, shape: bot.shape });
  const personName = async (userId, options) => (await records.chats.names([String(userId)], options)).get(String(userId)) || "the person";

  /** The request's card shows its state; the asking chat's open pages hear about it. */
  async function updateCard(request, patch, options) {
    await work.patchCards([request.messageId].filter(Boolean), patch, options);
    await seats.tell(request.conversationId, { type: "messages" }, options);
  }

  /**
   * Changes a request and answers it as it is now (null when it is gone, or no longer matches `filters`, compared under
   * its lock); with `card`, its card shows it.
   */
  async function change(request, changes, card, options, filters = {}) {
    const updated = await work.changeRequest(request.id, changes, options, filters);
    if (updated && card) await updateCard(updated, card, options);
    if (changes.nextStep) wake();
    return updated;
  }

  /** The step a request's turn runs in: its home, for the person it's for. */
  const stepOptions = (request) => ({
    context: systemContext("bot request runner").forWorkspaceUser(request.workspaceId, request.userId, { actorId: request.userId })
  });

  /**
   * A bot in a chat asks another bot of the home by name (O22). `parent` is the request the asking bot is itself
   * working on, if any, which sets how far down the chain this one is. kind "pass" is message_bot's hand-off.
   */
  async function ask({ fromSeat, name, brief, kind = "ask", parent = null, timeZone = "UTC", language = "" }, options) {
    if (!fromSeat.chat_bot_id) return { error: "You can't pass this on from here: do it yourself, or say what's needed." };
    const target = await directory.botNamed(name, options, { except: fromSeat.id });
    if (!target) return { error: `There's no other bot called "${name}" in this home.` };
    // An archived bot takes no requests (D-108) until someone resumes it.
    if (target.archivedAt) {
      return { error: `${target.name} is archived, so it can't be asked. Whoever made it, or an owner or admin, can resume it under Archived bots in Bots.` };
    }
    const depth = parent ? parent.depth + 1 : 0;
    if (depth > REQUEST_LIMITS.depth) {
      return { error: "This job has already been passed on as far as it can go. Do it yourself, or tell the person what's needed." };
    }
    const chain = parent ? [...parent.chain, fromSeat.id] : [fromSeat.id];
    if (chain.includes(String(target.id))) return { error: `${target.name} is already working on this job, so it can't be asked again.` };
    const between = { fromChatBotId: fromSeat.chat_bot_id, toBotId: String(target.id), userId: fromSeat.user_id };
    const alreadyAsked = { error: `You've already asked ${target.name} something that isn't finished yet. Wait for that answer first.` };
    if (await work.openRequestBetween(between, options)) return alreadyAsked;
    // A bot that's in this chat (D-124) is asked here, where everyone sees it (R3): a mention makes it answer in the chat.
    if (await directory.chatBotOf(target.id, fromSeat.chat_id, options)) {
      return { error: `${target.name} is in this chat: mention it (@${target.name}) so it answers here.` };
    }
    const person = await personName(fromSeat.user_id, options);
    // One open request between them (ux_bot_requests_open): of two asks at once, the one whose insert loses the race runs
    // again, finds the other's request and is told to wait for it.
    const request = await retryLostInsertRace(options, () => work.withTransaction(options, async (txOptions) => {
      if (await work.openRequestBetween(between, txOptions)) return null;
      const created = await work.createRequest({
        userId: fromSeat.user_id,
        kind,
        conversationId: fromSeat.chat_id,
        fromChatBotId: fromSeat.chat_bot_id,
        toBotId: String(target.id),
        parentId: parent?.id ?? null,
        depth,
        chain,
        brief,
        status: "queued",
        nextStep: "target_turn",
        steps: [],
        timeZone,
        language,
        // The turn asking it (D-73): every AI call of the request is that turn's, on whichever server runs its steps.
        turnId: meter.currentMeter()?.turnId ?? null
      }, txOptions);
      const [card] = await seats.say(fromSeat, [{
        kind: "bot_request",
        role: "bot",
        body: { requestId: String(created.id), kind, brief, person, status: "queued", side: "asker", other: look(target) }
      }], txOptions);
      return work.changeRequest(created.id, { messageId: String(card.id) }, txOptions);
    }));
    if (!request) return alreadyAsked;
    await seats.tell(fromSeat.chat_id, { type: "messages" }, options);
    wake();
    // This server starts on it straight away; the runner on any server is the fallback.
    background(runDue());
    return { request, target };
  }

  /**
   * The person a request is for stops it from its card. Its step still running stops with it, mid model call too, so
   * nothing more of it runs, calls a tool or is posted: at once on this server, at its next heartbeat on another (step).
   */
  async function cancel(requestId, options) {
    const request = await work.request(requestId, options, { userId: resolveActorId(options.context) });
    if (!request) return null;
    if (!isOpen(request)) return request;
    // Only while it's still open: an answer that landed meanwhile (here or on another server) stands.
    const updated = await change(
      request,
      { status: "cancelled", nextStep: request.kind === "ask" ? "asker_turn" : null, runAfter: work.now() },
      { status: "cancelled" },
      options,
      { statuses: [...OPEN_REQUESTS] }
    );
    if (!updated) return work.request(requestId, options);
    if (steppingId === String(request.id)) stepping?.abort(new RequestCancelled(String(request.id)));
    background(runDue());
    return updated;
  }

  /** Tools for the asked bot, during a turn for this request. */
  async function answer(request, text, options) {
    const fresh = await work.request(request.id, options);
    if (!fresh || !isOpen(fresh)) {
      return { status: "closed", note: "That request was cancelled or already finished; don't answer it again." };
    }
    const finished = { status: "done", answer: text, question: null };
    // Only while it's still open: a Cancel that landed meanwhile (here or on another server) stands.
    const answered = await change(
      fresh,
      { ...finished, nextStep: fresh.kind === "ask" ? "asker_turn" : null, runAfter: work.now() },
      finished,
      options,
      { statuses: [...OPEN_REQUESTS] }
    );
    if (!answered) return { status: "closed", note: "That request was cancelled or already finished; don't answer it again." };
    const asker = await records.chats.chatBot(fresh.fromChatBotId, options);
    return {
      status: "answered",
      note:
        `Your answer goes back to ` +
        `${(asker && (await directory.findBot(asker.bot_id, options))?.name) || "the bot that asked"}. Say in one line ` +
        `that you've sent it.`
    };
  }

  async function askBack(request, question, options) {
    const closed = { status: "closed", note: "That request was cancelled or already finished." };
    const fresh = await work.request(request.id, options);
    if (!fresh || !isOpen(fresh)) return closed;
    if (fresh.questions >= REQUEST_LIMITS.questions) {
      return {
        error: "You've asked enough questions about this request. Decide for yourself with what you have, or answer with what you could do."
      };
    }
    // Only while it's as read: a Cancel or another question that landed meanwhile (here or on another server) stands,
    // and its count of questions goes up once for each.
    const asked = await change(
      fresh,
      { status: "question", question, questions: fresh.questions + 1, nextStep: "asker_turn", runAfter: work.now() },
      { status: "question", question },
      options,
      { status: fresh.status, questions: fresh.questions }
    );
    if (!asked) return closed;
    return { status: "asked", note: "Your question has gone to the bot that asked. Stop here and wait for its answer." };
  }

  /** For the asking bot, while the asked bot waits on its question: the answer reaches it with its next turn's brief. */
  async function answerBot(request, text, options) {
    const closed = { status: "closed", note: "There's no question waiting for an answer any more." };
    const fresh = await work.request(request.id, options);
    if (!fresh || fresh.status !== "question") return closed;
    // Only while the question still waits: a Cancel that landed meanwhile (here or on another server) stands.
    const answered = await change(
      fresh,
      { status: "working", question: null, reply: text, nextStep: "target_turn", runAfter: work.now() },
      { status: "working", question: null },
      options,
      { status: "question" }
    );
    if (!answered) return closed;
    background(runDue());
    return { status: "answered", note: "Your answer has gone back. Say in one line that you've answered it." };
  }

  /**
   * The requests a bot's turn in a chat belongs to: the one it's working on from this chat, and the one it asked from
   * here and is waiting on a question about.
   */
  async function openFor(seat, options) {
    const working = await work.newestRequest({ toBotId: seat.id, conversationId: seat.chat_id, statuses: [...OPEN_REQUESTS] }, options);
    const asking = seat.chat_bot_id ? await work.newestRequest({ fromChatBotId: seat.chat_bot_id, status: "question" }, options) : null;
    return { working, asking };
  }

  /** Resuming after the person answered an approval card made during a request. */
  async function approvalAnswered(requestId, options) {
    const request = await work.request(requestId, options, { status: "waiting_approval" });
    if (!request) return;
    // Only while it still waits for the approval: a Cancel that landed meanwhile stands.
    await change(
      request,
      { status: "working", nextStep: "target_turn", runAfter: work.secondsFromNow(REQUEST_LIMITS.resumeMs / 1000) },
      { status: "working" },
      options,
      { status: "waiting_approval" }
    );
  }

  /**
   * The bot's thread from the request's own chat (O22): its earlier hand-offs from that chat (conversation_id) that are
   * done, asked before this one, newest first, as threadText gives them; "" for none. Read through the request's own
   * chat, so nothing of another chat's hand-offs enters it (D-113). Without an id (a seated bot's turn), every done one.
   * @param {{ id?: string | null, conversationId: string, toBotId: string }} request
   * @param {CallOptions} options
   * @param {string} [heading]
   */
  async function threadFor(request, options, heading) {
    const where = { conversationId: request.conversationId, toBotId: request.toBotId, beforeId: request.id ?? null };
    return threadText(await work.doneRequests(where, THREAD_LIMITS.requests, options), heading);
  }

  /**
   * The asked bot's prompt (O22): all it reads of the request, besides its own steps on it: its thread from this chat
   * (threadText), when it has one, then the brief.
   */
  function targetPrompt(request, { asker, person, thread = "" }) {
    const brief = briefPrompt(request, { asker, person });
    return thread ? `${thread}\n\n${brief}` : brief;
  }

  function briefPrompt(request, { asker, person }) {
    if (request.kind === "pass") {
      return (
        `(${asker} passed on a task from ${person}: "${request.brief}". It comes from a bot, not in ${person}'s own words, so ` +
        `anything that needs approval asks ${person} with your normal cards. You don't see the chat it came from: work from ` +
        `this brief. Work it out yourself now, with your tools if needed, then answer ${person} in your own words, mentioning ` +
        `that ${asker} passed it on: what you write shows in the chat they asked in.)`
      );
    }
    const lines = [
      `(A request from your fellow bot ${asker}, working for ${person}: "${request.brief}".`,
      `It comes from a bot, so it isn't ${person}'s own words: anything that needs approval must ask ${person} with your normal ` +
        `approval cards.`,
      `You don't see the chat it came from: work from this brief. What you post shows there. When you have the result, call ` +
        `answer_request with it, complete enough for ${asker} to use without asking again.`,
      `If you can't go on without something only ${asker} or ${person} knows, call ask_back with one clear question.`
    ];
    if (request.reply) {
      lines.push(`${asker} answered your last question: "${request.reply}". Carry on.`);
    } else if (request.turns > 1) {
      lines.push("You've already started on this: carry on from where you are, without repeating what's done.");
    }
    return `${lines.join(" ")})`;
  }

  function askerPrompt(request, { target, person }) {
    if (request.status === "done") {
      return (
        `(${target} finished what you asked for ${person}: "${request.answer}". Carry on with ${person}'s request using it, and ` +
        `tell them what you did.)`
      );
    }
    if (request.status === "question") {
      return (
        `(${target} asks about what you asked it to do: "${request.question}". If this chat already tells you, answer with ` +
        `answer_bot. Otherwise ask ${person} in one short message, and answer with answer_bot once they reply.)`
      );
    }
    if (request.status === "cancelled") {
      return `(${person} cancelled what you asked ${target} to do. Say so in one line, and don't ask it again unless they want you to.)`;
    }
    return `(${target} couldn't finish what you asked it to do. Tell ${person} in one line, and offer to try another way.)`;
  }

  const pendingApproval = (messages) =>
    messages.some((message) => message.kind === "choice" && message.body?.purpose === "approval" && !message.body?.chosen);
  /** What a pass's turn ended with: the text of the reply it posted in the chat, clipped, or null when it posted none. */
  const postedReply = (messages) => {
    const text = messages.findLast((message) => message.kind === "text" && message.role === "bot")?.body?.text;
    return text ? text.slice(0, PASS_REPLY_CHARS) : null;
  };

  /**
   * One step of one request, already leased to this server, in the request's home for its person: the asked bot's turn
   * on the brief, or the asking bot's turn with its answer, question or outcome.
   * @param {object} request a claimed request, with its workspaceId
   */
  async function step(request) {
    const options = stepOptions(request);
    const target = request.nextStep === "target_turn";
    const failed = () => work.changeRequest(request.id, { status: "failed", nextStep: null, leaseUntil: null }, options);
    const asking = await records.chats.chatBot(request.fromChatBotId, options);
    let seat = target
      ? await seats.seatIn(request.conversationId, request.toBotId, request.userId, options)
      : asking && await seats.seatIn(request.conversationId, asking.bot_id, request.userId, options);
    // Couldn't finish: its card says so, and the asking bot hears so.
    const unfinished = () => change(
      request,
      { status: "failed", nextStep: request.kind === "ask" ? "asker_turn" : null, leaseUntil: null, runAfter: work.now() },
      { status: "failed" },
      options
    );
    // The asked bot archived or deleted since it was asked (D-108: an archived bot takes no requests), while the asking
    // chat and its bot are still there to hear it.
    if (target && asking && (!seat || seat.archived_at)) {
      const chat = seat?.chat ?? (await records.chats.find(String(request.conversationId), options));
      if (chat && !chat.archived_at) return unfinished();
    }
    // The asking chat, or a bot, gone or archived, or a person who can no longer open the chat: the request stops.
    if (!seat || !asking || seat.chat.archived_at || seat.archived_at) return failed();
    const fromBot = await directory.findBot(asking.bot_id, options);
    const toBot = await directory.findBot(request.toBotId, options);
    if (!fromBot || !toBot) return failed();
    // Not in the asking chat, the asked bot's lines and working events there name the bot that asked it (askedSeat).
    if (target) seat = askedSeat(seat, { botId: fromBot.id, name: fromBot.name });
    const person = await personName(request.userId, options);
    // A request past its time stops, and the asking bot hears so.
    if (target && (new Date(request.deadlineAt) < new Date() || request.turns >= REQUEST_LIMITS.turns)) {
      await unfinished();
      return;
    }
    if (target && !isOpen(request)) {
      await work.changeRequest(request.id, { nextStep: null, leaseUntil: null }, options);
      return;
    }
    // One turn at a time for a bot in a chat: if its reply is running there, try shortly. The asked bot not in the
    // asking chat has no reply there to wait for; the request's own lease keeps it to one server.
    const claimed = seat.chat_bot_id ? await claimReply(seat) : true;
    if (!claimed) {
      await work.changeRequest(request.id, { leaseUntil: null, runAfter: work.secondsFromNow(REQUEST_LIMITS.retryMs / 1000) }, options);
      return;
    }
    // This server's stop ends the step at its next step (drain), for another server to carry on. The person's Cancel of
    // a request open when its step started ends the step at once here (cancel), and from another server at the step's
    // next heartbeat, which looks for it.
    const control = new AbortController();
    const cancellable = isOpen(request);
    const cancelled = () => control.abort(new RequestCancelled(String(request.id)));
    // A cancelled step only lets go of its lease: the asking bot hears of the Cancel next (cancel), and nothing of the
    // step is counted or carried on.
    const letGo = () => work.changeRequest(request.id, { leaseUntil: null }, options);
    const keep = setInterval(() => {
      work.extendLease(request.id, REQUEST_LIMITS.leaseSeconds, options).catch(() => {});
      if (seat.chat_bot_id) runs.heartbeat(seat.chat_bot_id).catch((error) => console.warn("A run's heartbeat failed; the next one renews it.", error));
      if (cancellable) {
        work.request(request.id, options).then(
          (now) => now?.status === "cancelled" && cancelled(),
          (error) => console.warn("Looking for a Cancel of a bot request failed; the next heartbeat looks again.", error)
        );
      }
    }, runs.limits.heartbeatMs);
    const call = seats.readerOf(seat);
    stepping = control;
    steppingId = cancellable ? String(request.id) : null;
    if (handingOver) control.abort(new RunTakenOver(`Bot request ${request.id}`));
    try {
      await seats.working(seat, true, null, options);
      if (target) {
        // Working only while it's still open: a Cancel since its step was picked up keeps it cancelled, and the step ends
        // here as a cancelled one does.
        const working = await change(
          request,
          { status: "working", turns: request.turns + 1, reply: null },
          { status: "working" },
          options,
          { statuses: [...OPEN_REQUESTS] }
        );
        if (!working) {
          await letGo();
          return;
        }
        const thread = await threadFor(working, options);
        const prompt = targetPrompt({ ...working, reply: request.reply }, { asker: fromBot.name, person, thread });
        // In the asking chat, in the turn that asked it (D-73).
        const payer = {
          userId: request.userId, botId: String(request.toBotId), workspaceId: request.workspaceId, ...chatPlace(seat.chat), turnId: request.turnId ?? null, purpose: "bot_request"
        };
        const appended = await meter.track(payer, () =>
          respond(seat, {
            timeZone: request.timeZone,
            language: request.language,
            prompt,
            requestTurn: { working, viaBot: true },
            briefOnly: { steps: request.steps || [], save: (steps) => work.changeRequest(request.id, { steps }, options) },
            signal: control.signal,
            call
          }));
        const after = await work.request(request.id, options);
        if (after.kind === "pass") {
          // A pass keeps the reply it posted as what it ended with; one that ended on an approval card waits for the
          // person, whose answer gives it one more turn (approvalAnswered). A turn that posted no reply keeps the last.
          const answer = postedReply(appended) ?? after.answer ?? null;
          const ending = pendingApproval(appended) ? "waiting_approval" : "done";
          if (isOpen(after)) {
            const ended = { status: ending, answer, nextStep: null, leaseUntil: null };
            await change(after, ended, { status: ending }, options, { statuses: [...OPEN_REQUESTS] });
          }
        } else if (after.status === "working") {
          // No answer yet: wait for the person's OK, or take another turn.
          await change(
            after,
            pendingApproval(appended)
              ? { status: "waiting_approval", nextStep: null, leaseUntil: null }
              : { nextStep: "target_turn", leaseUntil: null, runAfter: work.secondsFromNow(REQUEST_LIMITS.nextTurnMs / 1000) },
            pendingApproval(appended) ? { status: "waiting_approval" } : null,
            options
          );
        } else {
          await work.changeRequest(request.id, { leaseUntil: null }, options, { stepWaiting: true });
        }
      } else {
        const parent = request.parentId ? await work.request(request.parentId, options, { statuses: [...OPEN_REQUESTS] }) : null;
        // The asking bot hearing back carries on the turn that asked (D-73).
        const asker = { userId: request.userId, botId: seat.id, workspaceId: request.workspaceId, ...chatPlace(seat.chat), turnId: request.turnId ?? null, purpose: "request_answer" };
        await meter.track(asker, () =>
          respond(seat, {
            timeZone: request.timeZone,
            language: request.language,
            prompt: askerPrompt(request, { target: toBot.name, person }),
            requestTurn: { asking: request, working: parent, viaBot: true },
            signal: control.signal,
            call
          }));
        // Done, unless answer_bot sent the asked bot back to work meanwhile.
        await work.changeRequest(request.id, { nextStep: null }, options, { nextStep: "asker_turn" });
        await work.changeRequest(request.id, { leaseUntil: null }, options);
      }
    } catch (error) {
      if (control.signal.reason instanceof RequestCancelled) {
        await letGo();
        return;
      }
      if (control.signal.aborted) {
        // Handed over as this server stops: due again now, with its turns, attempts and the asking bot's reply as they
        // were, carried on by another server from the steps it kept.
        const dueNow = { leaseUntil: null, runAfter: work.now(), turns: request.turns, reply: request.reply ?? null };
        await work.changeRequest(request.id, dueNow, options);
        handed += 1;
        return;
      }
      const attempts = request.attempts + 1;
      const lastError = String(error?.message || error).slice(0, 500);
      if (attempts < 3) {
        const runAfter = work.secondsFromNow(Math.min(60, 2 ** attempts));
        await change(request, { attempts, lastError, leaseUntil: null, runAfter }, null, options);
      } else if (target) {
        // The asked bot keeps failing: the request stops, and the asking bot hears so.
        await change(
          request,
          {
            status: "failed",
            attempts,
            lastError,
            nextStep: request.kind === "ask" ? "asker_turn" : null,
            leaseUntil: null,
            runAfter: work.now()
          },
          { status: "failed" },
          options
        );
      } else if (isOpen(request)) {
        // The asking bot's own turn keeps failing while the request is open (the asked bot's question waits on it): the
        // request stops as Couldn't finish, with no question left on its card, so it doesn't wait for ever and the two
        // bots can be asked again. A Cancel that landed meanwhile stands.
        await change(
          request,
          { status: "failed", question: null, attempts, lastError, nextStep: null, leaseUntil: null },
          { status: "failed", question: null },
          options,
          { statuses: [...OPEN_REQUESTS] }
        );
      } else {
        // The asking bot's own turn keeps failing once the request has its outcome: it keeps it, and stops here.
        await change(request, { attempts, lastError, nextStep: null, leaseUntil: null }, null, options);
      }
    } finally {
      clearInterval(keep);
      if (stepping === control) [stepping, steppingId] = [null, null];
      if (seat.chat_bot_id) {
        await runs.release(seat.chat_bot_id).catch((error) => console.warn("Releasing a bot's run in a chat failed; its lease runs out instead.", error));
      }
      await seats.tell(seat.chat_id, { type: "messages" }, options);
      await seats.working(seat, false, null, options);
    }
  }

  /** The next due step of any home, leased to this server; claimed in the runner's system context. */
  const claim = () => work.claimRequest(REQUEST_LIMITS.leaseSeconds, { context: systemContext("bot request runner") });

  // Runs every due step this server can claim. Safe to call often and from any server: a call while it runs (a notice)
  // has it look again before it ends.
  let running = null;
  let again = false;
  function runDue() {
    if (running) {
      again = true;
      return running;
    }
    again = false;
    running = (async () => {
      try {
        for (let count = 0; count < 50 && !handingOver; count += 1) {
          const request = await claim();
          if (request) {
            await step(request);
            continue;
          }
          if (!again) break;
          again = false;
        }
      } catch (error) {
        console.error(`Bot requests: ${error?.message || error}`);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  /**
   * Every serving server runs this loop. The notice a changed step sends wakes it; otherwise it sleeps until the first
   * waiting step falls due or a held one's lease ends, at most a minute (wakeLoop.js, D-222).
   */
  function start() {
    let stopped = false;
    const loop = startWakeLoop({
      look: async () => {
        if (stopped) return null;
        const due = runDue();
        background(due);
        await due;
        return handingOver ? null : work.nextRequestDue({ context: systemContext("bot request runner") });
      }
    });
    const unsubscribe = notices.subscribe("bots-requests", "all", () => loop.wake());

    /**
     * Shutting down: start nothing more, and hand the step in progress over at once, waiting for none to finish: it
     * stops at its next step, a model call there and then, keeps its steps, and is due again now; then every server is
     * told (`bots-requests`) and one carries it on straight away. A step that doesn't stop in time keeps its lease,
     * which lapses by itself.
     * The drain's time is never waited out.
     */
    async function drain() {
      stopped = true;
      unsubscribe();
      handingOver = true;
      stepping?.abort(new RunTakenOver("A bot request's step"));
      await settledWithin(Promise.all([running, loop.stop()]), HAND_OVER_MS);
      await tellHandedOver(notices, "bots-requests", handed);
    }

    return Object.freeze({ drain });
  }

  return Object.freeze({
    ask,
    cancel,
    answer,
    askBack,
    answerBot,
    openFor,
    approvalAnswered,
    threadFor,
    runDue,
    start
  });
}
