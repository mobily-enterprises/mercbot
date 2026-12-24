import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { AccountError } from "./accountError.js";

// Metering (D-56, D-73): every AI call, a computer's time and its commands' computation are recorded for the home,
// person and bot they were for. Work done for someone runs inside a meter's track(); every AI request, text or
// pictures, whichever provider serves it, goes through createMeteredFetch's fetch. The meter's recorder opens the call
// before it goes out and finishes it, with the provider's own figures, before handing back the response; a call that
// fails, is cut or never answers is still recorded, as an estimate. Mercbot's own recorder (usage.js) counts what each
// piece of work used and what it cost at its provider; a copy built on Mercbot may provide its own
// (`mercbot.usage-recorder`), which may refuse work before it starts (refuseWork), and may open a call for a shorter
// reply than it asks for: a reply that shorter limit cuts ends with the recorder's refusal (whenCapReached).

/** Commands' computation, and a computer's time, is opened a block at a time, ten minutes of it, renewed while they run. */
export const COMPUTATION_BLOCK_SECONDS = 600;

/** The status of work a recorder refused before it started. */
const REFUSED = 402;
/** A model's text is about four characters a token: what an estimate counts by. */
const CHARS_PER_TOKEN = 4;

/**
 * What an AI call used, from how it ended (D-73): the provider's own figures (with the cost it reported, if it did),
 * nothing for a failed call, and for a call that gave none, an estimate from its request's and answer's size.
 * @param {number | undefined} requestChars
 * @param {{ state?: string, cacheHit?: number, cacheMiss?: number, output?: number, images?: number, reportedCost?: number, outputChars?: number }} outcome
 */
export function callFigures(requestChars, outcome) {
  const state = outcome.state || "no_usage";
  const tokens = (chars) => Math.round((chars || 0) / CHARS_PER_TOKEN);
  const usage = state === "done" ? outcome : state === "failed" ? {} : { cacheMiss: tokens(requestChars), output: tokens(outcome.outputChars) };
  return {
    state,
    cacheHit: usage.cacheHit || 0,
    cacheMiss: usage.cacheMiss || 0,
    output: usage.output || 0,
    images: usage.images || 0,
    ...(Number.isFinite(usage.reportedCost) ? { reportedCost: usage.reportedCost } : {})
  };
}

/** @typedef {{ userId: string, title: string, body: string, actionLabel: string, code: string }} WorkAsk */

const ASK_FIELDS = Object.freeze(["userId", "title", "body", "actionLabel", "code"]);

/** A refusal's ask with each of its fields as text, or null when one is missing or empty. */
function askOf(ask) {
  const fields = ASK_FIELDS.map((field) => [field, ask?.[field] == null ? "" : String(ask[field])]);
  return fields.every(([, value]) => value.trim()) ? Object.fromEntries(fields) : null;
}

/**
 * The refusal of work before it starts, for a recorder a copy provides: 402, its code, the sentence the person sees,
 * and `notice`, what a bot says in place of the work it didn't start. `ask`, when given, is what one person has to do
 * before the work can run (D-281): met inside a bot's turn, it becomes a card in the chat for that person alone, with
 * `title`, `body` and a button saying `actionLabel`, whose press hands `code` to the page's extensions.answerAsk.
 * @param {string} message
 * @param {{ code: string, notice?: string, ask?: WorkAsk }} refusal
 */
export function refuseWork(message, { code, notice = message, ask = undefined }) {
  const asked = ask === undefined ? null : askOf(ask);
  if (ask !== undefined && !asked) throw new TypeError("refuseWork's ask names a person (userId), a title, a body, an actionLabel and a code.");
  return new AccountError(REFUSED, message, { code, params: { notice, ...(asked ? { ask: asked } : {}) } });
}

/**
 * The refusal of work before it started, if an error is one or was caused by one: its sentence, what a bot says in
 * its place, and its `ask` when it has one (refuseWork). Null for any other error.
 * @param {unknown} error
 * @returns {{ message: string, notice: string, ask?: WorkAsk } | null}
 */
export function refusalOf(error) {
  for (let at = error, depth = 0; at && depth < 5; at = at.cause, depth += 1) {
    if ((at.statusCode ?? at.status) !== REFUSED) continue;
    const refusal = { message: String(at.message || ""), notice: String(at.params?.notice || at.message || "") };
    // A refusal forwarded from another server (computers.js forward) keeps its ask in its params.
    const ask = at.params?.ask ? askOf(at.params.ask) : null;
    return ask ? { ...refusal, ask } : refusal;
  }
  return null;
}

const NOTHING = () => {};

/** @typedef {"direct" | "room" | "app"} ChatKind */

/**
 * The kinds of chat a call can be for (usage_events.chat_kind): a person's one-to-one chat with a bot, a room, and an
 * app's own chat.
 * @type {ReadonlyArray<ChatKind>}
 */
export const CHAT_KINDS = Object.freeze(["direct", "room", "app"]);
// An id as the tables keep a chat's and a message's (bigint), an app's id (apps.id) and a purpose (usage_events.purpose).
const ROW_ID = /^[1-9]\d{0,18}$/u;
const APP_ID = /^[\w-]{1,24}$/u;
const PURPOSE = /^[a-z][a-z0-9_-]{0,19}$/u;

/**
 * The chat, turn and purpose track() is given, checked: each named one as it is, a chat named as a whole (its kind,
 * and its app for an app's chat), ids as strings. A value it doesn't know is a call site's mistake, refused before
 * any work runs.
 * @param {Record<string, unknown>} who
 */
function placeOf(who) {
  const has = (field) => Object.hasOwn(who, field);
  const optional = (field, pattern) => {
    const value = who[field] ?? null;
    if (value !== null && !pattern.test(String(value))) throw new TypeError(`track() was given a ${field} it doesn't know: ${JSON.stringify(value)}.`);
    return value === null ? null : String(value);
  };
  const placed = {};
  if (has("purpose")) placed.purpose = optional("purpose", PURPOSE);
  if (has("turnId")) placed.turnId = optional("turnId", ROW_ID);
  if (has("chatId") || has("chatKind") || has("appId")) {
    const chatId = optional("chatId", ROW_ID);
    const chatKind = who.chatKind ?? null;
    const appId = optional("appId", APP_ID);
    if (chatKind !== null && !CHAT_KINDS.includes(chatKind)) throw new TypeError(`track() was given a chatKind it doesn't know: ${JSON.stringify(chatKind)}.`);
    if ((chatId === null) !== (chatKind === null)) throw new TypeError("track() names a chat by its chatId and its chatKind together.");
    if ((appId === null) !== (chatKind !== "app")) throw new TypeError("track() names an appId for an app's chat, and only for one.");
    Object.assign(placed, { chatId, chatKind, appId });
  }
  return placed;
}

/** `listener`, called the first time only. */
function once(listener) {
  let heard = false;
  return () => {
    if (heard) return;
    heard = true;
    listener();
  };
}

// The process's one carrier of who the work in progress is for, and where it's recorded: each meter's track() puts
// its own `recorder` there with the person, bot and home, and `recordError`, where the AI providers' failures go
// (AccountFeature: `mercbot.provider-failures` when a feature provides it, else the server log). Work run with
// counting() also has `calls` there, where each AI call made inside it adds what it used, work run with untracked()
// its `caller`, who the warning for each of its calls names, a call run with sendingSharedStart() `sharedStart`, and
// one run with sendingFixedStart() `fixedStart`, its path's name.
const context = new AsyncLocalStorage();

/**
 * Who the work in progress is for: the person, bot, home, recurring task, kind of work, purpose, chat and turn track()
 * was given, without where things go.
 * @returns {{ userId?: string, botId?: string, workspaceId?: string, task?: { kind: string, id: string }, work?: string, purpose?: string, chatId?: string | null, chatKind?: ChatKind | null, appId?: string | null, turnId?: string | null } | null}
 */
function currentWho() {
  const store = context.getStore();
  if (!store) return null;
  const { recorder: _recorder, recordError: _recordError, calls: _calls, onWork: _onWork, caller: _caller, ...rest } = store;
  const { sharedStart: _sharedStart, fixedStart: _fixedStart, ...who } = rest;
  return who;
}

/**
 * The kind of work in progress, which decides what the model runs on (D-59): "background" or "build"
 * if track() was told so, otherwise "chat".
 * @returns {"chat" | "build" | "background"}
 */
export function currentWork() {
  return context.getStore()?.work || "chat";
}

/**
 * The person the work in progress is for (track()'s `userId`), or null: whose turn or run it is, so its news reaches
 * them (D-133).
 * @returns {string | null}
 */
export function currentPerson() {
  const userId = context.getStore()?.userId;
  return userId == null ? null : String(userId);
}

/**
 * Runs AI work that is done outside tracked work on purpose, named by its caller ("bots.answer-once"): each AI call made
 * in it charges no home and logs a warning naming that caller (logUntrackedCalls), so a host can see whether each is
 * legitimate. It changes nothing inside tracked work, which stays recorded for whom it's for.
 * @template T
 * @param {string} caller a stable name for the call site, never anything a person wrote
 * @param {() => T} work
 * @returns {T}
 */
export function untracked(caller, work) {
  if (typeof caller !== "string" || !caller.trim()) throw new TypeError("untracked(caller, work) needs the caller's name.");
  return context.run({ ...context.getStore(), caller }, work);
}

/**
 * Runs one AI call that sends the start every home's bots' requests share (D-274): it asks to be routed with the others
 * (`prompt_cache_key`), and, when it sent all of what its route's warm-up warms (`warms`), is recorded as having sent
 * it (`sharedStart` in the recorder's `open`), which is what holds that warm-up back. A call that shares only the
 * start's beginning is routed with it but not recorded so. Only the model call itself: what the work does around it is
 * recorded as it is.
 * @template T
 * @param {() => T} call
 * @param {boolean} [warms]
 * @returns {T}
 */
export function sendingSharedStart(call, warms = true) {
  return context.run({ ...context.getStore(), sharedStart: warms ? "warms" : "routed" }, call);
}

// A fixed start's name: a few lowercase words joined by dashes, part of the key its calls are routed by.
const FIXED_START_NAME = /^[a-z]+(?:-[a-z]+){0,4}$/u;

/**
 * Runs one AI call of a path whose system text is fixed, the same in every home (Stagehand's browser steps, the script
 * writer, a chat's summary…), so its provider routes the path's calls together, as the shared start's are (D-274):
 * `prompt_cache_key` is `mercbot-<name>-` and a digest of the model and system text, a new key whenever the text
 * changes. It is never recorded as sending the bots' shared start, so it never holds that start's warm-up back.
 * With `{ unlessNamed: true }` it names the path only when no path is named already, so a model's own default
 * (replyModel's `reply-aside`) never hides the path that runs it (a discussion's turn).
 * @template T
 * @param {string} name the path, such as "browser-step"
 * @param {() => T} call
 * @param {{ unlessNamed?: boolean }} [options]
 * @returns {T}
 */
export function sendingFixedStart(name, call, { unlessNamed = false } = {}) {
  if (!FIXED_START_NAME.test(String(name))) throw new TypeError(`sendingFixedStart(name, call) needs a short dashed name, not ${JSON.stringify(name)}.`);
  if (unlessNamed && context.getStore()?.fixedStart) return call();
  return context.run({ ...context.getStore(), fixedStart: name }, call);
}

// Where the warning for each AI call outside tracked work goes: the server's log once the account feature hands it
// over (fastify's, structured: fields, then the message), the console before that.
// readable-check: allow no-process-state - per-process: where this process writes its own log lines, set once at boot
let untrackedLog = { warn: (fields, message) => console.warn(message, fields) };

/**
 * Sends the warning for each AI call outside tracked work to `log` (fastify's, `warn(fields, message)`). Answers the
 * log it replaces.
 * @param {{ warn: (fields: object, message: string) => void }} log
 */
export function logUntrackedCalls(log) {
  const before = untrackedLog;
  untrackedLog = log;
  return before;
}

/**
 * The meter the account feature provides (`mercbot.meter`): work tracked for a person, bot and home, and recorded for
 * them through `recorder` (usage.js, or the copy's own). The AI providers' failures inside tracked work go to
 * `recordError`.
 * @param {object} dependencies
 * @param {Pick<import("./types.js").UsageRecorder, "open" | "finish" | "release" | "startComputation" | "renewComputation" | "finishComputation" | "startComputerTime" | "renewComputerTime" | "finishComputerTime">} dependencies.recorder
 * @param {(failure: { kind: string, provider: string, status: number | null, message: string }) => Promise<void>} [dependencies.recordError]
 */
export function createMeter({ recorder, recordError }) {
  /**
   * Runs work for a person, bot and home; what it uses is recorded for them, and for the recurring task it runs for
   * (`task`, a routine's or a watch's run, D-132), which work it starts inside carries on counting for. `onWork` hears,
   * once, that the work has started: when its first AI call goes out, the recorder having let it (a recurring task's
   * run counts from there, D-132). Work in a paused home, or whose first call is refused, never starts.
   *
   * Which AI path its calls are on (D-73, amended 7 Dec 2026): `chatId`, `chatKind` and `appId` name the chat the work
   * is for, as a whole (naming `chatId` or `chatKind` sets all three: an app only for an app's chat), and `turnId` the
   * person's message whose turn it is, shared by every call that message causes (the reply, its tool loop, pictures,
   * the computer's browser steps, a check before the reply). `purpose` names what its calls are for (usage_events.purpose,
   * up to 20 lowercase letters, digits, "_" or "-"), on the work's own model only: a call on another path (browser steps,
   * pictures, a warm-up) keeps the purpose its client gives. Each is carried to every call made inside the work, nested
   * work included, unless that work names its own; null takes it away (a call no message caused).
   * @template T
   * @param {{
   *   userId?: string, botId?: string, workspaceId?: string, task?: { kind: "routine" | "watch", id: string },
   *   work?: "chat" | "build" | "background", onWork?: () => void, purpose?: string | null,
   *   chatId?: string | null, chatKind?: ChatKind | null, appId?: string | null, turnId?: string | null
   * }} who
   * @param {() => T} work
   * @returns {T}
   */
  function track({ onWork, ...who }, work) {
    const outer = context.getStore();
    const placed = { ...who, ...placeOf(who) };
    // Work tracked inside other work hears its start too: it's that work's.
    const heard = onWork ? once(onWork) : outer?.onWork || NOTHING;
    return context.run({ ...outer, ...placed, onWork: heard, recorder, ...(recordError ? { recordError } : {}) }, work);
  }

  /**
   * Runs work, with `calls` collecting what each AI call made inside it uses, however it is recorded: a promise per
   * call, settled once the call has ended, of its provider, its kind of AI (when its client names one) and its figures
   * (callFigures). What a caller that answers for its own work's cost counts, and nothing else the same person or bot
   * does meanwhile (a discussion's cap, D-115).
   * @template T
   * @param {Array<Promise<{ provider?: string, kind?: string } & ReturnType<typeof callFigures>>>} calls
   * @param {() => T} work
   * @returns {T}
   */
  function counting(calls, work) {
    return context.run({ ...context.getStore(), calls }, work);
  }

  /**
   * Opens a first block of a bot's computer's time before it starts, for whom `computer` names or else the work in
   * progress. Throws the recorder's refusal (refuseWork) when it won't have it. Answers the block: renew(seconds) it
   * each block (blockSeconds) while the computer is awake, with the whole seconds awake since the last record, which the
   * recorder counts then (false: put it to sleep), and settle(seconds) when it sleeps, with the rest; one that couldn't
   * start is let go with release(), and counts nothing (D-206).
   * @param {{ computerId: string, botId?: string, userId?: string, workspaceId?: string }} computer
   */
  async function startComputerTime(computer) {
    const ticket = await recorder.startComputerTime({ ...currentWho(), ...computer });
    return Object.freeze({
      blockSeconds: COMPUTATION_BLOCK_SECONDS,
      renew: (seconds) => recorder.renewComputerTime(ticket, seconds),
      settle: (seconds) => recorder.finishComputerTime(ticket, seconds),
      release: async () => recorder.release(ticket)
    });
  }

  /**
   * Opens a first block of a command's computation before it starts, for whom `work` names or else the work in
   * progress. Throws the recorder's refusal when it won't have it. Answers the block: renew() it each block
   * (blockSeconds) while the command runs (false: stop the command), and settle(seconds) when it ends.
   * @param {{ botId?: string, userId?: string, workspaceId?: string }} work
   */
  async function startComputation(work) {
    const ticket = await recorder.startComputation({ ...currentWho(), ...work });
    return Object.freeze({
      blockSeconds: COMPUTATION_BLOCK_SECONDS,
      renew: () => recorder.renewComputation(ticket),
      settle: (seconds) => recorder.finishComputation(ticket, seconds)
    });
  }

  return Object.freeze({
    track,
    // Who the work in progress is for, to carry to another server (null outside tracked work).
    currentMeter: currentWho,
    counting,
    startComputerTime,
    startComputation
  });
}

// Development only (D-48 evaluations; a staging or production start refuses it, aiSettingsProblems): with
// MERCBOT_TRACE_DIR set, each model request's body and its response are written there, one file per call, to see
// exactly what the model was sent. The counter numbers the files across the whole process.
let traced = 0;
async function trace(dir, init, response) {
  if (!dir) return;
  const { writeFile, mkdir } = await import("node:fs/promises");
  await mkdir(dir, { recursive: true });
  traced += 1;
  const body = await response.clone().text().catch(() => "");
  await writeFile(
    `${dir}/${String(traced).padStart(4, "0")}.json`,
    JSON.stringify({ request: JSON.parse(String(init?.body || "null")), response: body.slice(0, 200000) }, null, 1)
  );
}

/** The network, as it is when a call goes out (tests put a stand-in in its place). */
const network = (input, init) => fetch(input, init);

/**
 * fetch for AI clients: each call is recorded through the meter tracking the work in progress. Every kind of AI's
 * requests come through here (providers/index.js, aiFetch). A call outside tracked work belongs to no one, so it goes
 * out unrecorded, with a warning in the server's log naming its caller (untracked).
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env The server's, for the development trace folder.
 * @param {string} provider which provider these calls go to (a provider layer's id)
 * @param {{ kind?: string, purpose?: string }} [recorded] the kind of AI they are recorded as, and what they're for
 *   (aiFetch's work); without them, the provider's kind and the work in progress
 * @param {typeof fetch} [send] how each call goes out: the network, or the provider's own sending (DeepInfra's Flex,
 *   whose attempts that didn't answer are no call of their own: the call recorded is the one that answered, Q7)
 */
export function createMeteredFetch(env, provider, recorded = {}, send = network) {
  return (input, init) => meteredFetch(env.MERCBOT_TRACE_DIR, provider, recorded, send, input, init);
}

// What an AI provider's failure keeps: its own words, short, without the key or anything shaped like part of one.
const KEPT_MESSAGE = 300;
const LONG_TOKEN = /[\w-]{32,}/gu;
const KEY_PART = 8;

/**
 * Text with the key taken out, and with it any word holding 8 of its characters in a row (a provider may say back the
 * start or the end of a key) and any token of 32 or more letters, digits, - and _ (another key, or a request's ID).
 * @param {string} text
 * @param {string} secret the key
 */
export function withoutSecrets(text, secret) {
  const parts = [];
  for (let at = 0; at + KEY_PART <= secret.length; at += 1) parts.push(secret.slice(at, at + KEY_PART));
  const words = text.replace(/\S+/gu, (word) => (parts.some((part) => word.includes(part)) ? "[key]" : word));
  return (secret ? words.split(secret).join("[key]") : words).replace(LONG_TOKEN, "[…]");
}

/**
 * The provider's own words from a failed answer: the error's message in its JSON, else the text.
 * @param {string} text
 */
function failureWords(text) {
  try {
    const body = JSON.parse(text);
    const said = body?.error?.message ?? body?.error ?? body?.message ?? body?.detail;
    if (typeof said === "string") return said;
  } catch {
    // Not JSON: the text itself.
  }
  return text;
}

/**
 * Keeps a failure of the work in progress where the meter's `recordError` sends it, never failing the caller's work.
 * @param {{ kind: string, provider: string, status: number | null, message: string }} failure
 * @param {string} secret the provider's key, never kept
 */
function keepFailure(failure, secret) {
  const recordError = context.getStore()?.recordError;
  if (!recordError) return;
  const message = withoutSecrets(failure.message.replace(/\s+/gu, " ").trim(), secret).slice(0, KEPT_MESSAGE) || "No message.";
  Promise.resolve(recordError({ ...failure, message })).catch((error) => console.warn("Keeping an AI provider's failure failed; the work carries on.", error));
}

/**
 * Where the AI providers' failures go when no feature keeps them (`mercbot.provider-failures`): one line each in the server
 * log, the message already without the key (keepFailure).
 * @param {{ kind: string, provider: string, status: number | null, message: string }} failure
 */
export async function logAiFailure({ kind, provider, status, message }) {
  console.warn(`The ${kind} AI's provider ${provider} failed${status === null ? "" : ` with ${status}`}: ${message}`);
}

/**
 * fetch that keeps each failed answer (status 400 or more) and each request that never got one, unless the caller
 * stopped it (a request that ran out of its own time is kept) or its recorder refused it (refusalOf), through the
 * meter's `recordError`: what kind of AI, which provider, the status and the provider's words. It wraps the provider's
 * own fetch, so a Flex call DeepInfra refused and then answered at Standard is no failure.
 * @param {typeof fetch} send
 * @param {{ kind: string, provider: string, secret: string }} where
 * @returns {typeof fetch}
 */
export function keepingErrors(send, { kind, provider, secret }) {
  return async (input, init) => {
    let response;
    try {
      response = await send(input, init);
    } catch (error) {
      const stopped = init?.signal?.aborted && init.signal.reason?.name !== "TimeoutError";
      // Work its recorder refused (before it went out, or when its limit cut the reply) is no provider's failure.
      if (!stopped && !refusalOf(error)) keepFailure({ kind, provider, status: null, message: String(error?.message || error) }, secret);
      throw error;
    }
    if (!response.ok) {
      response
        .clone()
        .text()
        .catch(() => "")
        .then((text) => keepFailure({ kind, provider, status: response.status, message: failureWords(text) || `Answered ${response.status}.` }, secret));
    }
    return response;
  };
}

/**
 * The provider's own figures in a response's body: its tokens (cache hits, cache misses and output) in DeepSeek's,
 * the OpenAI-style or the Anthropic form, or Gemini's usageMetadata with the pictures it made; what it really cost
 * when it says (DeepInfra's estimated_cost, tier and promotions included); and the tier that served it. Null when
 * the body has none.
 * @param {any} body
 */
export function usageOf(body) {
  if (body?.usageMetadata) {
    const meta = body.usageMetadata;
    const cached = Number(meta.cachedContentTokenCount) || 0;
    const parts = (body.candidates || []).flatMap((candidate) => candidate?.content?.parts || []);
    return {
      state: "done",
      cacheHit: cached,
      cacheMiss: Math.max(0, (Number(meta.promptTokenCount) || 0) - cached),
      output: (Number(meta.candidatesTokenCount) || 0) + (Number(meta.thoughtsTokenCount) || 0),
      images: parts.filter((part) => part?.inlineData?.data).length
    };
  }
  const usage = body?.usage;
  if (!usage) return null;
  const served = {
    state: "done",
    ...(body.service_tier ? { tier: body.service_tier } : {}),
    ...(Number.isFinite(usage.estimated_cost) ? { reportedCost: usage.estimated_cost } : {})
  };
  // The Anthropic format counts cached and uncached input separately (D-48).
  if ("input_tokens" in usage) {
    return {
      ...served,
      cacheHit: Number(usage.cache_read_input_tokens) || 0,
      cacheMiss: (Number(usage.input_tokens) || 0) + (Number(usage.cache_creation_input_tokens) || 0),
      output: Number(usage.output_tokens) || 0
    };
  }
  const cacheHit = Number(usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens) || 0;
  return {
    ...served,
    cacheHit,
    cacheMiss: Number(usage.prompt_cache_miss_tokens ?? Math.max(0, (usage.prompt_tokens || 0) - cacheHit)) || 0,
    output: Number(usage.completion_tokens) || 0
  };
}

/**
 * The provider's figures in a streamed reply: the last OpenAI-style chunk that carries usage, or the Anthropic
 * stream's message_start (input) and message_delta (output). Null when it carried none.
 * @param {string} text the whole stream
 */
export function streamedUsageOf(text) {
  let found = null;
  let anthropic = null;
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue;
    let event;
    try {
      event = JSON.parse(line.slice(5).trim());
    } catch {
      continue;
    }
    if (event?.type === "message_start" && event.message?.usage) anthropic = { ...event.message.usage };
    else if (event?.type === "message_delta" && event.usage && anthropic) anthropic = { ...anthropic, ...event.usage };
    else if (event?.usage) found = usageOf(event);
  }
  return anthropic ? usageOf({ usage: anthropic }) : found;
}

/** Records how a call ended, never failing it: a call that can't be recorded is left to its recorder. */
function settle(recorder, { opened, heard }, outcome) {
  heard(outcome);
  return Promise.resolve()
    .then(() => recorder.finish(opened, outcome))
    .catch((error) => console.warn("Recording an AI call failed; the call carries on.", error));
}

/**
 * Whether a provider's answer says its reply stopped at its length limit: the OpenAI form's finish_reason, the
 * Anthropic form's stop_reason (its stream's message_delta too), Gemini's finishReason or the Responses form's
 * incomplete_details.
 * @param {any} body
 */
function stoppedAtLimit(body) {
  if (!body || typeof body !== "object") return false;
  if (body.stop_reason === "max_tokens" || body.delta?.stop_reason === "max_tokens") return true;
  if ((body.incomplete_details ?? body.response?.incomplete_details)?.reason === "max_output_tokens") return true;
  return [...(body.choices || []), ...(body.candidates || [])].some((one) => one?.finish_reason === "length" || one?.finishReason === "MAX_TOKENS");
}

/**
 * Whether a whole answer, a body or a stream of `data:` events, says its reply stopped at its length limit.
 * @param {string} text
 */
function endedAtLimit(text) {
  const parsed = (json) => {
    try {
      return JSON.parse(json);
    } catch {
      return null;
    }
  };
  const body = parsed(text);
  if (body) return stoppedAtLimit(body);
  return text.split("\n").some((line) => line.startsWith("data:") && stoppedAtLimit(parsed(line.slice(5).trim())));
}

/**
 * The refusal a capped call ends with when its limit cut its reply: what its recorder's ticket names
 * (`whenCapReached`, refuseWork's message, code and notice), or null when it names none.
 * @param {any} opened the recorder's ticket
 */
function capRefusal(opened) {
  const when = opened?.whenCapReached;
  if (!when?.message || !when.code) return null;
  return refuseWork(String(when.message), { code: String(when.code), notice: String(when.notice || when.message) });
}

/** The figures in a body, or for a body with none, what it says for an estimate. */
function outcomeOf(text) {
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // A body that isn't JSON carries no figures.
  }
  return usageOf(body) || { state: "no_usage", outputChars: text.length };
}

// The longest reply a request asks for, in the OpenAI, Anthropic or Gemini form, and whether it asks for pictures
// (Gemini's image output), how many, and at what size (Gemini's imageConfig.imageSize, such as "1K", "2K" or "4K";
// a request that names none gets the provider's default).
const MOST_OUTPUT = /"(?:max_tokens|max_completion_tokens|max_output_tokens|maxOutputTokens)"\s*:\s*(\d+)/u;
const ASKS_FOR_PICTURES = /"responseModalities"\s*:\s*\[[^\]]*"IMAGE"/u;
const PICTURES = /"candidateCount"\s*:\s*(\d+)/u;
const PICTURE_SIZE = /"imageSize"\s*:\s*"([^"]+)"/u;
// The model a request asks for: the OpenAI and Anthropic forms name it in the body, Gemini's in its address
// (".../models/<model>:generateContent").
const BODY_MODEL = /"model"\s*:\s*"([^"]{1,200})"/u;
// The key a request asks its provider to route it by (D-274): the shared start's, a path's own, or one its client named.
const START_KEY = /"prompt_cache_key"\s*:\s*"([^"]{1,200})"/u;
const ADDRESS_MODEL = /\/models\/([^/:?#]{1,200})[:?#]/u;

/**
 * A body that sends the shared start (`name` "start") or a path's fixed start (sendingFixedStart), with the key its
 * provider routes such requests by (D-274): a provider's prompt cache only serves a prefix where the request lands, so
 * Together and DeepInfra route requests with the same `prompt_cache_key` as one group. The key names the start (its
 * model and system text, which every home's calls share): the same for every home and server, a new one when the start
 * changes. A body that isn't a chat request with a system message, or names a key already, is sent as it is.
 * @param {string} body
 * @param {string} name
 */
function withStartKey(body, name) {
  let request;
  try {
    request = JSON.parse(body);
  } catch {
    return body;
  }
  const system = request?.messages?.[0];
  if (system?.role !== "system" || request.prompt_cache_key) return body;
  const text = typeof system.content === "string" ? system.content : JSON.stringify(system.content);
  const digest = createHash("sha256").update(`${request.model || ""}\n${text}`).digest("hex").slice(0, 24);
  return JSON.stringify({ ...request, prompt_cache_key: `mercbot-${name}-${digest}` });
}

// The tokens Gemini counts an image as, at most, at each resolution a request may ask for (generationConfig's
// mediaResolution, or a part's own mediaResolution.level): Gemini 3's and 4's figures (aistudio.google.com/docs/
// media-resolution, read 2026-12-19), more than earlier models count, so never fewer than a call is billed for.
const IMAGE_TOKENS = Object.freeze({
  MEDIA_RESOLUTION_LOW: 280,
  MEDIA_RESOLUTION_MEDIUM: 560,
  MEDIA_RESOLUTION_HIGH: 1120,
  MEDIA_RESOLUTION_ULTRA_HIGH: 2240
});

/**
 * A request's size in characters, for what it may cost and an estimate when it reports none: its body's length, with
 * each image it sends inline (Gemini's inlineData) at a resolution it names counted as the tokens Gemini bills it as, at
 * CHARS_PER_TOKEN characters a token, in place of its base64 characters, which a big photo has millions of. An image
 * at no named resolution is counted by its characters, as is everything else.
 * @param {string} body
 */
function requestChars(body) {
  if (!body.includes("\"inlineData\"")) return body.length;
  let request;
  try {
    request = JSON.parse(body);
  } catch {
    return body.length;
  }
  const resolution = request?.generationConfig?.mediaResolution;
  const contents = [request?.systemInstruction, ...(Array.isArray(request?.contents) ? request.contents : [])];
  const parts = contents.flatMap((content) => (Array.isArray(content?.parts) ? content.parts : []));
  return parts.reduce((chars, part) => {
    const data = part?.inlineData?.data;
    const tokens = IMAGE_TOKENS[part?.mediaResolution?.level || resolution];
    return typeof data === "string" && tokens ? chars - data.length + tokens * CHARS_PER_TOKEN : chars;
  }, body.length);
}

/**
 * The model a request asks for, from its body or its address, or null when it names none.
 * @param {Parameters<typeof fetch>[0]} input
 * @param {string} body
 */
function modelOf(input, body) {
  const address = String(input instanceof Request ? input.url : input ?? "");
  return BODY_MODEL.exec(body)?.[1] || ADDRESS_MODEL.exec(address)?.[1] || null;
}

/**
 * @param {string | undefined} traceDir
 * @param {string | undefined} provider
 * @param {{ kind?: string, purpose?: string }} recorded
 * @param {typeof fetch} send
 * @param {Parameters<typeof fetch>[0]} input
 * @param {Parameters<typeof fetch>[1]} init
 */
async function meteredFetch(traceDir, provider, recorded, send, input, init) {
  const store = context.getStore();
  if (!store?.recorder) {
    // One line per call: who made it (untracked's caller), its kind of AI, provider and work; nothing it sends.
    untrackedLog.warn(
      { event: "ai_call_untracked", caller: store?.caller || "unnamed", kind: recorded.kind ?? null, provider: provider ?? null, work: recorded.purpose ?? null },
      "An AI call was made outside tracked work, so no home's usage records it."
    );
    const response = await send(input, init);
    await trace(traceDir, init, response).catch((error) => console.warn("Tracing a model request failed; the request carries on.", error));
    return response;
  }
  const { recorder, calls, sharedStart, fixedStart, ...who } = store;
  // A call site's purpose names the calls on the work's own model (its client recorded as that work); a call on
  // another path, or a warm-up, keeps its own.
  const ownWork = who.work || "chat";
  const purpose = (recorded.purpose === ownWork || !recorded.purpose) && who.purpose ? who.purpose : recorded.purpose || ownWork;
  const sent = typeof init?.body === "string" ? init.body : "";
  // A call sending the shared start, or a path's fixed start, asks to be routed with the others that do (D-274).
  const body = sharedStart ? withStartKey(sent, "start") : fixedStart ? withStartKey(sent, fixedStart) : sent;
  if (body !== sent) init = { ...init, body };
  const asked = MOST_OUTPUT.exec(body);
  const size = requestChars(body);
  const asksForPictures = ASKS_FOR_PICTURES.test(body);
  // Opened first: if the recorder refuses it, or can't open it, the call doesn't go out.
  const opened = await recorder.open({
    userId: who.userId,
    botId: who.botId,
    workspaceId: who.workspaceId,
    task: who.task,
    work: purpose,
    // Which AI path it's on (track()'s chat and turn): null for none.
    chatId: who.chatId ?? null,
    chatKind: who.chatKind ?? null,
    appId: who.appId ?? null,
    turnId: who.turnId ?? null,
    kind: recorded.kind,
    provider,
    // It sent the start every home's bots share (sendingSharedStart, D-274).
    ...(sharedStart === "warms" ? { sharedStart: true } : {}),
    // The key it asks to be routed by, or null: which start it sent, so a cold call can be told from a different start.
    startKey: START_KEY.exec(body)?.[1] ?? null,
    // The model the call asks its provider for, so a recorder can tell one model's calls from another's.
    model: modelOf(input, body),
    // Its size, an image it sends counted as the tokens it's billed as (requestChars).
    requestChars: size,
    mostOutput: Number(asked?.[1]) || undefined,
    // A body that names its longest reply can be sent asking for a shorter one, as the recorder answers.
    capsOutput: Boolean(asked),
    pictures: asksForPictures ? Number(PICTURES.exec(body)?.[1]) || 1 : 0,
    // The size its pictures are asked at, or null: none asked for, or the provider's default.
    pictureSize: (asksForPictures && PICTURE_SIZE.exec(body)?.[1]) || null
  });
  // A recorder may open the call for a shorter reply than it asks for, answering that length: the call asks for no more.
  const shortened = Boolean(asked) && Number.isSafeInteger(opened?.mostOutput) && opened.mostOutput < Number(asked[1]);
  const capped = shortened ? { ...init, body: body.replace(asked[0], asked[0].replace(/\d+$/u, String(opened.mostOutput))) } : init;
  // A reply that shorter limit cut is recorded as reaching its cap (`capReached`), and then ends with the refusal its
  // ticket names, whatever it wrote: thinking that never reached an answer, or half of one, isn't the reply.
  const reached = (text, outcome) => (shortened && endedAtLimit(text) ? { ...outcome, capReached: true } : outcome);
  store.onWork();
  // Work that counts its own calls (counting) hears how this one ended, as the recorder does.
  let heard = () => {};
  if (calls) {
    calls.push(new Promise((resolve) => {
      heard = (outcome) => resolve({ provider, kind: recorded.kind, ...callFigures(size, outcome) });
    }));
  }
  const ticket = { opened, heard };
  let response;
  try {
    response = await send(input, capped);
  } catch (error) {
    await settle(recorder, ticket, { state: "cut" });
    throw error;
  }
  await trace(traceDir, capped, response).catch((error) => console.warn("Tracing a model request failed; the request carries on.", error));
  if (!response.ok) {
    await settle(recorder, ticket, { state: "failed" });
    return response;
  }
  const refusal = shortened ? capRefusal(opened) : null;
  // A streamed reply is recorded when its stream ends, from its last figures; a stream cut short is an estimate.
  if (/event-stream/iu.test(response.headers.get("content-type") || "")) {
    const ended = response.clone().text().then(
      async (text) => {
        const outcome = reached(text, streamedUsageOf(text) || { state: "no_usage", outputChars: text.length });
        await settle(recorder, ticket, outcome);
        return outcome.capReached === true;
      },
      () => settle(recorder, ticket, { state: "cut" }).then(() => false)
    );
    if (!refusal) return response;
    // The caller's stream ends with the refusal, once the call is recorded, when its limit cut it.
    const body = response.body.pipeThrough(new TransformStream({
      async flush() {
        if (await ended) throw refusal;
      }
    }));
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  }
  const text = await response.clone().text().catch(() => null);
  const outcome = text === null ? { state: "cut" } : reached(text, outcomeOf(text));
  await settle(recorder, ticket, outcome);
  if (refusal && outcome.capReached) throw refusal;
  return response;
}
