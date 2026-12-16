import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { estimateAtProvider, kindOf, reportedCostNano } from "./cost.js";
import { CHAT_KINDS, callFigures } from "./meter.js";

// Mercbot's own recorder (D-56, D-73): every AI call, a computer's time awake and its commands' computation are counted
// for their home, person and bot, with what the call cost as its provider reported it, else as unknown (D-272: Mercbot
// keeps no price list, and an unknown cost is counted apart, never as $0). It never refuses work. Each finished piece of
// work adds to its day's and its month's totals, so reports cost the same however busy a home is; an AI call and each
// block of a computer's time awake (D-206) also keep their own row for DETAIL_DAYS days. A copy built on Mercbot may record work its
// own way instead (`mercbot.usage-recorder`, types.js).

/** Per-call detail is kept this many days (D-73), in daily partitions. */
export const DETAIL_DAYS = 14;
const MINUTE_MS = 60 * 1000;
/** A bot's home and name, kept this long for its calls, for at most this many bots. */
const BOT_FOR_MS = 10 * MINUTE_MS;
const BOTS_KEPT = 2000;
/** How a call ended when it gave no figures of its own: counted as an estimate. */
const ESTIMATES = Object.freeze(["cut", "lost", "no_usage"]);

/** The search entries the usage tables add, by table. */
export const USAGE_FILTERS = Object.freeze({
  usageEvents: Object.freeze({
    createdSince: { type: "dateTime", actualField: "created_at", filterOperator: ">=" },
    // The calls in one chat: a goal's spending (spentSince).
    chatIs: { type: "id", actualField: "chat_id", filterOperator: "=" },
    // Calls for anything but a warm-up of a provider's prompt cache (warmUpLedger.js, D-274).
    purposeNot: { type: "string", actualField: "purpose", filterOperator: "!=" }
  }),
  usageDaily: Object.freeze({
    dayFrom: { type: "date", actualField: "day", filterOperator: ">=" },
    dayBefore: { type: "date", actualField: "day", filterOperator: "<" }
  }),
  usageMonthly: Object.freeze({
    monthFrom: { type: "date", actualField: "month", filterOperator: ">=" },
    homeFrom: { type: "integer", actualField: "workspace_id", filterOperator: ">=" },
    homeBefore: { type: "integer", actualField: "workspace_id", filterOperator: "<" }
  }),
  usageTasksDaily: Object.freeze({
    dayFrom: { type: "date", actualField: "day", filterOperator: ">=" },
    dayBefore: { type: "date", actualField: "day", filterOperator: "<" }
  }),
  computerDays: Object.freeze({
    dayBefore: { type: "date", actualField: "day", filterOperator: "<" }
  }),
  usageJobs: Object.freeze({
    claimedBefore: { type: "dateTime", actualField: "claimed_at", filterOperator: "<" },
    // The claims of the periods before one: the last upkeep of the Vault's keys before this hour's (vaultKeys.js).
    periodBefore: { type: "string", actualField: "period", filterOperator: "<" }
  })
});

/** An id as the tables keep it, or null. */
export const idOf = (value) => (/^[1-9]\d{0,18}$/u.test(String(value ?? "")) ? String(value) : null);
/** A home's id for its keys: 0 for none. */
export const homeOf = (value) => Number(idOf(value) || 0);
/** The day (UTC) a moment is in, "YYYY-MM-DD". */
export const dayOf = (at) => at.toISOString().slice(0, 10);
/** The month (UTC) a moment is in, "YYYY-MM". */
export const monthOf = (at) => at.toISOString().slice(0, 7);

/**
 * Who a piece of work is for (R8): the person the work names (whose message started a turn, or who set background work
 * up), or none (a chat's summary, which nobody asked for), never the bot's maker; and the bot's home and name, by its bot,
 * whatever home the work names, or the work's own home when it names no bot this copy has. Each bot is read once every
 * few minutes.
 * @param {{ botMaker: (botId: string, options: object) => Promise<{ madeBy: string | null, workspaceId: string, name: string } | null> }} directory
 * @param {object} options the call options to read bots with
 * @param {() => Date} now
 */
export function createWhoFor(directory, options, now) {
  const bots = new Map();

  async function botOf(botId) {
    const id = idOf(botId);
    if (!id) return null;
    const kept = bots.get(id);
    if (kept && now().getTime() - kept.at < BOT_FOR_MS) return kept.bot;
    const bot = await directory.botMaker(id, options);
    bots.delete(id);
    if (bots.size >= BOTS_KEPT) bots.delete(bots.keys().next().value);
    bots.set(id, { at: now().getTime(), bot });
    return bot;
  }

  /** @param {{ botId?: string, userId?: string, workspaceId?: string }} work */
  return async function whoFor({ botId, userId, workspaceId }) {
    const bot = await botOf(botId);
    return {
      workspaceId: homeOf(bot?.workspaceId ?? workspaceId),
      userId: idOf(userId),
      botId: bot ? idOf(botId) : null,
      botName: bot?.name || null
    };
  };
}

/**
 * Adds to a totals row, creating it when it's the first: the key's row is changed in place, or created with these
 * amounts, and when another server created it meanwhile, changed in place after all.
 */
export async function addTo(handle, key, amounts, also, txOptions) {
  const added = { ...also };
  for (const [field, amount] of Object.entries(amounts)) added[field] = handle.raw("?? + ?", [handle.column(field, ""), amount]);
  if (await handle.patchWhere(key, added, { ...txOptions, returning: "count" })) return;
  const created = await handle.createMany([{ ...key, ...amounts, ...also }], {
    ...txOptions,
    onConflict: { keys: Object.keys(key), action: "ignore" },
    returning: "count"
  });
  if (!created) await handle.patchWhere(key, added, { ...txOptions, returning: "count" });
}

/**
 * What an AI call used, from how it ended: the provider's own figures, or for a call that gave none, an estimate from
 * its size; a failed call used nothing. With its cost (`costNano`): what the provider reported, nothing for a failed
 * call, and otherwise null, unknown (D-272).
 * @param {{ provider?: string | null, requestChars?: number, pictures?: number }} ticket
 * @param {{ state?: string, cacheHit?: number, cacheMiss?: number, output?: number, images?: number, reportedCost?: number, tier?: string, outputChars?: number }} outcome
 */
export function callUsage(ticket, outcome) {
  const figures = callFigures(ticket.requestChars, outcome);
  const { reportedCost: _reportedCost, ...used } = figures;
  return {
    ...used,
    servedBy: [ticket.provider, outcome.tier].filter((part) => part && part !== "default").join("/") || null,
    costNano: figures.state === "failed" ? 0 : reportedCostNano(figures)
  };
}

/**
 * Whether a piece of work's cost is unknown (D-272): an AI call whose provider reported none. A computer's time and
 * commands' computation cost Mercbot nothing at a provider.
 * @param {{ kind: string, costNano?: number | null }} event
 */
const costUnknown = (event) => event.kind !== "computer" && event.kind !== "computation" && !Number.isFinite(event.costNano);

/**
 * The measures a finished piece of work adds to its totals: a cost that's unknown adds nothing to the cost, and is
 * counted apart (`unknownCostCalls`), never as $0.
 * @param {{ kind: string, state: string, cacheHit?: number, cacheMiss?: number, output?: number, images?: number, seconds?: number, costNano?: number | null }} event
 */
export function measuresOf(event) {
  // A computer was counted a day at a time until 2 Dec 2026, its days as its uses; now its seconds awake.
  return {
    calls: event.kind === "computer" || event.kind === "computation" ? 0 : 1,
    estimatedCalls: ESTIMATES.includes(event.state) ? 1 : 0,
    cacheHitTokens: event.cacheHit || 0,
    cacheMissTokens: event.cacheMiss || 0,
    outputTokens: event.output || 0,
    images: event.images || 0,
    seconds: event.seconds || 0,
    costNano: event.costNano || 0,
    unknownCostCalls: costUnknown(event) ? 1 : 0
  };
}

/**
 * Which AI path a call was on (D-73, amended 7 Dec 2026), as its row keeps it: its chat (id, kind, and app for an app's
 * chat) when the meter names a whole one Mercbot knows, else none, and the turn of the person's message that caused it,
 * or none. A copy's meter, or one forwarded from another server, never makes a call's row fail.
 * @param {{ chatId?: unknown, chatKind?: unknown, appId?: unknown, turnId?: unknown }} call
 * @returns {{ chatId: string | null, chatKind: import("./meter.js").ChatKind | null, appId: string | null, turnId: string | null }}
 */
export function pathOf({ chatId, chatKind, appId, turnId }) {
  const chat = idOf(chatId);
  const kind = CHAT_KINDS.includes(/** @type {any} */ (chatKind)) ? /** @type {import("./meter.js").ChatKind} */ (chatKind) : null;
  const app = kind === "app" && /^[\w-]{1,24}$/u.test(String(appId ?? "")) ? String(appId) : null;
  const whole = chat !== null && kind !== null && (kind !== "app" || app !== null);
  return { chatId: whole ? chat : null, chatKind: whole ? kind : null, appId: whole ? app : null, turnId: idOf(turnId) };
}

/**
 * The key an AI call asked to be routed by (D-274), as its row keeps it: `prompt_cache_key` as the call sent it (the
 * shared start's `mercbot-start-…`, a fixed start's `mercbot-<path>-…`, or one its client named), or null for none or
 * one the column can't keep whole. A copy's meter, or one forwarded from another server, never makes a call's row fail.
 * @param {unknown} key
 * @returns {string | null}
 */
export const startKeyOf = (key) => (typeof key === "string" && /^[\x21-\x7e]{1,80}$/u.test(key) ? key : null);

/**
 * The fields of a piece of work's own row (an AI call, or a time a computer was awake).
 * @param {Record<string, any>} event
 */
export function eventRow(event) {
  return {
    workspaceId: event.workspaceId,
    userId: idOf(event.userId),
    botId: idOf(event.botId),
    botName: event.botName || null,
    kind: event.kind,
    purpose: event.purpose || "",
    state: event.state,
    servedBy: event.servedBy || null,
    // The call sent the start every home's bots share (D-274).
    sharedStart: event.sharedStart === true,
    // The key it asked to be routed by: which start it sent (D-274).
    startKey: startKeyOf(event.startKey),
    // Which AI path it was on: its chat and the person's message whose turn caused it, or none.
    ...pathOf(event),
    cacheHitTokens: event.cacheHit || 0,
    cacheMissTokens: event.cacheMiss || 0,
    outputTokens: event.output || 0,
    images: event.images || 0,
    seconds: event.seconds || 0,
    // Null when it's unknown (D-272).
    costNano: Number.isFinite(event.costNano) ? event.costNano : null,
    createdAt: event.at.toISOString()
  };
}

/** The kinds of recurring task whose work is counted on its own (D-132): a routine's runs and a watch's. */
const TASK_KINDS = Object.freeze(["routine", "watch"]);

/**
 * The recurring task a piece of work ran for, as the meter carries it (`task` in track()'s who), or null: a routine or
 * a watch, by its id.
 * @param {unknown} task
 * @returns {{ kind: "routine" | "watch", id: string } | null}
 */
export function taskOf(task) {
  const kind = task?.kind;
  const id = String(task?.id ?? "");
  return TASK_KINDS.includes(kind) && /^[\w:-]{1,64}$/u.test(id) ? { kind, id } : null;
}

/** The key of a task's day's row: its home, day (UTC) and task. */
const taskDayKey = (workspaceId, task, at) => ({ workspaceId, day: dayOf(at), taskKind: task.kind, taskId: task.id });

/**
 * Adds a finished piece of work to its recurring task's day (D-132), when it ran for one: its AI calls and their cost,
 * and `also`'s amounts (a copy's own columns). A computer's day is the computer's, never a task's.
 * @param {any} handle the task totals' handle (or a copy's view of them)
 * @param {Record<string, any>} event
 * @param {Record<string, number>} also
 * @param {(handle: any, key: object, amounts: object, also: object, txOptions: object) => Promise<void>} add addTo, or a copy's own
 */
export async function countForTask(handle, event, also, add, txOptions) {
  const task = taskOf(event.task);
  if (!task || event.kind === "computer") return;
  const amounts = { calls: event.kind === "computation" ? 0 : 1, costNano: event.costNano || 0, unknownCostCalls: costUnknown(event) ? 1 : 0, ...also };
  await add(handle, taskDayKey(event.workspaceId, task, event.at), amounts, { userId: Number(event.userId || 0) }, txOptions);
}

/**
 * Counts the runs of recurring tasks (D-132), whoever records what they use: each run adds one to its task's day,
 * once, however often its server is taken over.
 * @param {object} dependencies
 * @param {Record<string, any>} dependencies.resources the account feature's handles
 * @param {(reason: string) => object} dependencies.systemContext the feature's system scope
 * @param {() => Date} [dependencies.now]
 */
export function createTaskRuns({ resources, systemContext, now = () => new Date() }) {
  const { usageTasksDaily } = resources;
  /**
   * One run of a task, for its home and the person it runs as.
   * @param {{ kind: string, id: string, workspaceId: string | number, userId?: string | number | null }} run
   */
  async function countRun({ workspaceId, userId, ...task }) {
    const found = taskOf(task);
    const home = homeOf(workspaceId);
    if (!found || !home) return false;
    const options = { context: systemContext("count a run of a home's recurring task") };
    await retryLostInsertRace(options, () => usageTasksDaily.withTransaction(options, (txOptions) =>
      addTo(usageTasksDaily, taskDayKey(home, found, now()), { runs: 1 }, { userId: Number(idOf(userId) || 0) }, txOptions)));
    return true;
  }
  return Object.freeze({ countRun });
}

/** The keys of a piece of work's totals rows: its home, bot, person and kind. */
export const totalsKey = (event) => ({
  workspaceId: event.workspaceId, botId: Number(event.botId || 0), userId: Number(event.userId || 0), kind: event.kind
});

/**
 * @param {object} dependencies
 * @param {Record<string, any>} dependencies.resources the account feature's handles
 * @param {(reason: string) => object} dependencies.systemContext the feature's system scope
 * @param {{ botMaker: (botId: string, options: object) => Promise<{ madeBy: string | null, workspaceId: string, name: string } | null> }} dependencies.directory
 * @param {() => Date} [dependencies.now]
 */
export function createUsageRecorder({ resources, systemContext, directory, now = () => new Date() }) {
  const { usageEvents, usageDaily, usageMonthly, usageTasksDaily } = resources;
  const system = (reason) => ({ context: systemContext(reason) });
  const whoFor = createWhoFor(directory, system("read a bot's maker, home and name for its usage"), now);

  /** Runs work in one transaction, again if a first use of a row raced another server's. */
  function inTransaction(reason, work) {
    const options = system(reason);
    return retryLostInsertRace(options, () => usageDaily.withTransaction(options, work));
  }

  /**
   * Adds a finished piece of work to its day's and its month's totals, and keeps an AI call's or a computer's time
   * awake its own row for the days detail is kept (commands' computation has none). `event.at` is when it's counted.
   */
  async function count(event, txOptions) {
    const key = totalsKey(event);
    const amounts = measuresOf(event);
    const named = event.botName ? { botName: event.botName } : {};
    await addTo(usageDaily, { ...key, day: dayOf(event.at) }, amounts, named, txOptions);
    await addTo(usageMonthly, { ...key, month: `${monthOf(event.at)}-01` }, amounts, named, txOptions);
    await countForTask(usageTasksDaily, event, {}, addTo, txOptions);
    if (event.kind === "computation") return;
    await usageEvents.create(eventRow(event), { ...txOptions, returning: "none" });
  }

  const counted = (event) => inTransaction("count a piece of work in its home's usage", (txOptions) => count(event, txOptions)).then(() => true);

  /**
   * Opens an AI call before it goes out, for the person, bot and home it's for, the recurring task it runs for, the
   * chat and turn it's on (pathOf), and the key it asks to be routed by (startKeyOf).
   * @param {{ userId?: string, botId?: string, workspaceId?: string, task?: { kind: string, id: string }, work?: string, kind?: string, provider?: string, model?: string | null, requestChars?: number, pictures?: number, sharedStart?: boolean, startKey?: string | null, chatId?: string | null, chatKind?: string | null, appId?: string | null, turnId?: string | null }} call
   */
  async function open(call) {
    const who = await whoFor(call);
    return {
      ...who,
      // aiFetch names the kind its work runs on (D-72); a call made without it is its provider's kind.
      kind: call.kind || kindOf(call.provider),
      purpose: call.work || "chat",
      provider: call.provider || null,
      sharedStart: call.sharedStart === true,
      startKey: startKeyOf(call.startKey),
      requestChars: Math.max(0, Math.round(call.requestChars || 0)),
      pictures: Math.max(0, Math.round(call.pictures || 0)),
      task: taskOf(call.task),
      ...pathOf(call)
    };
  }

  /**
   * Counts an AI call, from how it ended.
   * @param {Awaited<ReturnType<typeof open>>} ticket
   * @param {{ state: "done" | "failed" | "cut" | "no_usage", cacheHit?: number, cacheMiss?: number, output?: number, images?: number, reportedCost?: number, tier?: string, outputChars?: number }} outcome
   */
  async function finish(ticket, outcome) {
    return counted({ ...ticket, ...callUsage(ticket, outcome), at: now() });
  }

  /** Work that didn't start: nothing was opened that needs letting go. */
  async function release() {
    return true;
  }

  /**
   * A bot's computer's time, before it starts: it's its chat's, for no task.
   * @param {{ computerId: string, botId?: string, userId?: string, workspaceId?: string }} computer
   */
  async function startComputerTime({ computerId, ...work }) {
    return { ...(await whoFor(work)), computerId: Number(computerId), kind: "computer", purpose: "computer" };
  }

  /**
   * Counts seconds a computer was awake, up to now, each part on the UTC day it fell (D-206): a block that crossed
   * midnight is two. No seconds, no row.
   * @param {Awaited<ReturnType<typeof startComputerTime>>} ticket
   * @param {number} seconds
   */
  async function countAwake(ticket, seconds) {
    const total = Math.max(0, Math.round(seconds || 0));
    if (!total) return true;
    const end = now();
    const from = end.getTime() - total * 1000;
    const before = Math.min(total, Math.max(0, Math.ceil((Date.parse(`${dayOf(end)}T00:00:00.000Z`) - from) / 1000)));
    const parts = [[before, new Date(from)], [total - before, end]].filter(([part]) => part > 0);
    await inTransaction("count a computer's time awake in its home's usage", async (txOptions) => {
      for (const [part, at] of parts) await count({ ...ticket, state: "done", seconds: part, servedBy: "mercbot", costNano: 0, at }, txOptions);
    });
    return true;
  }

  /**
   * A command's computation, before it starts.
   * @param {{ botId?: string, userId?: string, workspaceId?: string }} work
   */
  async function startComputation(work) {
    return { ...(await whoFor(work)), kind: "computation", purpose: "command", task: taskOf(work.task) };
  }

  /** A command still running carries on: Mercbot never stops one for what it uses. */
  async function renewComputation() {
    return true;
  }

  /**
   * Counts a command's computation when it ends: the seconds it ran.
   * @param {Awaited<ReturnType<typeof startComputation>>} ticket
   * @param {number} seconds
   */
  async function finishComputation(ticket, seconds) {
    return counted({ ...ticket, state: "done", seconds: Math.max(0, Math.round(seconds || 0)), servedBy: "mercbot", costNano: 0, at: now() });
  }

  /**
   * What a person's work on one bot in a home has cost since a moment, in dollars (a goal's spending): from the
   * calls' own rows while those are kept, and after that from the daily totals counted from that day. With `chatId`,
   * only its work in that chat (a goal's, D-48 amended 2026-12-12), from the calls' own rows alone, the only ones that
   * keep the chat: a goal begun before the oldest of them counts what they still hold.
   * @param {{ workspaceId: string, userId: string, botId: string, chatId?: string | null, since: string | Date }} spend
   */
  async function spentSince({ workspaceId, userId, botId, chatId = null, since }) {
    const from = new Date(since);
    const options = system("add up what a person's work on one bot has cost since a goal began");
    const who = { workspaceId: homeOf(workspaceId), botId: Number(botId), userId: Number(userId) };
    const chat = idOf(chatId);
    const total = { total: { sum: "costNano" } };
    const detailKept = chat || now().getTime() - from.getTime() < (DETAIL_DAYS - 1) * 24 * 60 * MINUTE_MS;
    const where = { ...who, ...(chat ? { chatIs: chat } : {}) };
    const [row] = detailKept
      ? await usageEvents.aggregate({ measures: total, filters: { ...where, createdSince: from.toISOString() } }, options)
      : await usageDaily.aggregate({ measures: total, filters: { ...who, dayFrom: dayOf(from) } }, options);
    return (Number(row?.total) || 0) / 1e9;
  }

  /** Mercbot pauses no home's work. */
  async function pausedMessage() {
    return null;
  }

  return Object.freeze({
    // What some tokens cost, as a call is counted: what the provider reported, else unknown (D-107, D-272).
    estimateNano: estimateAtProvider,
    open,
    finish,
    release,
    startComputation,
    renewComputation,
    finishComputation,
    startComputerTime,
    // An awake computer's next block: the seconds since its last record (the block that ran out) are counted, and it
    // carries on, as Mercbot never puts one to sleep for what it uses.
    renewComputerTime: countAwake,
    // The rest of a computer's time when it sleeps: the seconds since its last block was counted.
    finishComputerTime: countAwake,
    spentSince,
    pausedMessage
  });
}
