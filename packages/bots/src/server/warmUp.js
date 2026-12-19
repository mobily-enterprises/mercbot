import { REASONING, chatModel, modelTools } from "@jskit-ai/agent/server";
import { logSideEffect } from "@jskit-ai/kernel/server/runtime/appEnvironment";
import { appEnvironment, isStagingOrProduction } from "@jskit-ai/kernel/shared/support/appEnvironment";
import { sendingSharedStart } from "@local/account/meter";
import { aiKind, modelSettings, settingOf } from "@local/account/model";
import { WARM_UP_PURPOSE } from "@local/account/warm-up";
import { generateText } from "ai";

// Keeping the shared start warm (D-274): a provider's prompt cache keeps a prompt's start about an hour, shared across
// its fleet, so every home's bots' requests start with the same instructions and tools (sharedStart). Each server checks
// every minute, and once the latest finished call that sent that start (a bot's reply, the Builder's aside, or a
// warm-up: usage_events.shared_start) is over 9 minutes old, a tiny call to each provider bots' replies run on (Together
// for the fast AI, DeepInfra's Flex for the slow one, the route bots' background work takes) sends the whole start a real
// call sends and asks for one token, claimed by one server, so the start never goes 10 minutes unwarmed. It's off unless the
// copy's configuration turns it on (`aiWarmUp: { enabled: true }`, config/extensions.js), as a copy of its own shouldn't
// spend by default, and AI_WARMUP=off turns it off again. Outside staging and production it never reaches a provider: it
// logs what it would send (JSKIT's logSideEffect), unless the kind runs on the stand-in model (D-83). Its calls are
// recorded for no home, person or bot, as being for "warm_up" (usage_events.purpose): the install's own work.

/**
 * The longest a provider's cache of the shared start goes without a call that sent it, real or a warm-up (the owner,
 * 7 Dec: Together's was cold 18 minutes after a real call, while a warm-up on a fixed 10-minute clock skipped).
 */
export const WARM_UP_MS = 10 * 60 * 1000;
/** How often each server checks whether a warm-up is due. */
export const CHECK_MS = 60 * 1000;
/** A warm-up is due once the latest call that sent the shared start is this old: a check a minute warms it within WARM_UP_MS. */
export const DUE_MS = WARM_UP_MS - CHECK_MS;
// One server's warm-up holds the provider's claim a minute less than the next is due, so no other server sends one in
// the same window, and the next window's is free.
const CLAIM_MS = DUE_MS - CHECK_MS;

/**
 * The kinds of AI bots' replies run on, each on the route those replies take (providers/index.js WORK): the fast one's
 * chats, and the slow one's background work (routines, watch runs, goal rounds), at DeepInfra's Flex. The Builder's own
 * route ("build") isn't warmed: its replies never send the shared start, nor do a Builder's role's other turns (a
 * Builder of its own's, and a main bot's that is the Builder too in an app's chat), whose tools are its role's (botTools.js
 * buildersRole, D-59). A main bot that is the Builder too sends it everywhere else: its hand-off to Making apps comes after it.
 */
const WARMED = Object.freeze([
  Object.freeze({ kind: "premium", work: "chat" }),
  Object.freeze({ kind: "economy", work: "background" })
]);

/** What a warm-up says after the shared start: the chat's first message, where a reply's Mercbot's notes begin. */
export const WARM_UP_NOTE = "Mercbot's note (not the person's words): this call only keeps the start of the prompt warm. Answer with one word.";

/**
 * Whether warm-ups are on: the copy's configuration turns them on, and AI_WARMUP=off turns them off.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {{ aiWarmUp?: { enabled?: boolean } } | null | undefined} config
 */
export function warmUpOn(env, config) {
  return config?.aiWarmUp?.enabled === true && settingOf(env, "AI_WARMUP").toLowerCase() !== "off";
}

/** The shared start's tools as a request offers them, with nothing to run: one output token never calls a tool. */
function offeredTools(tools) {
  return Object.fromEntries(Object.entries(modelTools(tools)).map(([key, { execute: _execute, ...tool }]) => [key, tool]));
}

/**
 * @param {object} dependencies
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {{ aiWarmUp?: { enabled?: boolean } } | null} dependencies.config the app's configuration
 * @param {import("@local/account/server/types").Meter} dependencies.meter records each call, for no home
 * @param {(work: string) => { instructions: string, tools: Record<string, object> }} dependencies.sharedStart the start a turn of `work` sends (botTurns.js)
 * @param {{ info: (fields: object, message: string) => void, warn: Function }} dependencies.log the server's
 * @param {() => Date} [dependencies.now]
 */
export function createWarmUps({ env, config, meter, sharedStart, log, now = () => new Date() }) {
  const { lastCallAt, claim } = meter.warmUps;

  /**
   * One provider's warm-up, if it's due: what happened, as `{ kind, provider, done }`, `done` one of "sent", "logged"
   * (not sent outside staging and production), "warm" (real work warmed it lately), "claimed" (another server's turn)
   * or "not set up".
   */
  async function warm({ kind, work }) {
    const ai = aiKind(env, kind);
    if (!ai?.apiKey) return { kind, provider: null, done: "not set up" };
    const provider = ai.layer.id;
    const outcome = (done) => ({ kind, provider, done });
    if (!ai.standIn && !isStagingOrProduction(env)) {
      logSideEffect(log, appEnvironment(env), {
        kind: "AI warm-up",
        summary: `the warm-up of ${ai.layer.name}'s prompt cache`,
        details: { provider },
        reason: "only staging and production call an AI provider for it"
      });
      return outcome("logged");
    }
    const at = now();
    // A call that sent the shared start, a real one or a warm-up, within DUE_MS keeps it warm until the next check.
    if (await lastCallAt({ kind, since: new Date(at.getTime() - DUE_MS) })) return outcome("warm");
    if (!(await claim({ provider, at, claimFor: CLAIM_MS }))) return outcome("claimed");
    const start = sharedStart(work);
    const model = chatModel(modelSettings(env, work, { purpose: WARM_UP_PURPOSE }));
    // For no home, person or bot: the install's own work, recorded as a warm-up that sent the shared start (which a
    // warm-up's skip never counts, warmUpLedger.js). The same instructions, tools and reasoning a reply sends
    // (botAgent.js generateReply, runLoop), so the provider renders the same start.
    await meter.track({}, () => sendingSharedStart(() => generateText({
      model,
      instructions: start.instructions,
      messages: [{ role: "user", content: WARM_UP_NOTE }],
      tools: offeredTools(start.tools),
      providerOptions: REASONING.on,
      maxOutputTokens: 1,
      maxRetries: 0
    })));
    return outcome("sent");
  }

  /** Every provider's warm-up that's due, each on its own: one that fails is logged, and tried at the next. */
  async function runOnce() {
    if (!warmUpOn(env, config)) return [];
    return Promise.all(WARMED.map((entry) => warm(entry).catch((error) => {
      log.warn({ kind: entry.kind }, `An AI warm-up failed; the next one tries again. ${error?.message || error}`);
      return { kind: entry.kind, provider: null, done: "failed" };
    })));
  }

  let timer = null;

  /** Checks every CHECK_MS while the server serves, when warm-ups are on, warming each provider that's due. */
  function start() {
    if (timer || !warmUpOn(env, config)) return;
    timer = setInterval(runOnce, CHECK_MS);
    timer.unref();
  }

  /** Warms no more. */
  function stop() {
    clearInterval(timer);
    timer = null;
  }

  return Object.freeze({
    runOnce,
    start,
    stop
  });
}
