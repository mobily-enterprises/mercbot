// THIS FILE ALONE IS REWIRED BY THE PORT.
//
// The characterization tests reach everything else over HTTP. What no route reaches is built here, from the app's own
// modules, as the server builds it: the three queue loops' claims (routines, Apps' jobs and bot requests run in the
// background on a listening server, never for a request), the Apps tables a home's records live in (only the Builder
// bot's tools make them), the accounts a bot's turn may use (only a bot's tools ask for them) and AnyAPI's
// rows for a home's tables. When the port changes how these are constructed (handles and table resources in place of
// Knex), only this file changes; the tests that call it stay as they are.
import { createTestResourceRuntime } from "@jskit-ai/resource-runtime/test";
import { __testables as anyapiTestables, createAnyapi } from "../../../packages/apps/src/server/anyapi.js";
import { createRegistry } from "../../../packages/apps/src/server/registry.js";
import { startAppJobRunner } from "../../../packages/bots/src/server/appJobRunner.js";
import { createBotRequests } from "../../../packages/bots/src/server/botRequests.js";
import {
  botRequestResource,
  botRoutineResource,
  chatBotResource,
  messageResource
} from "../../../packages/bots/src/server/records/tableResources.js";
import { createChatRules } from "../../../packages/bots/src/server/records/rowPolicies.js";
import { REQUEST_SEARCH, ROUTINE_SEARCH, createWorkRepository } from "../../../packages/bots/src/server/records/workRepository.js";
import { startRoutineRunner } from "../../../packages/bots/src/server/routineRunner.js";
import { ACCOUNT_FILTERS, createAccounts } from "../../../packages/integrations/src/server/accounts.js";
import { pluginAccountResource } from "../../../packages/integrations/src/server/tableResources.js";
import { withinOrFail } from "../../support/within.mjs";

const QUIET = Object.freeze({ publish: async () => {}, publishEach: async () => {}, subscribe: () => () => {} });
const HOUR_MS = 60 * 60 * 1000;
// A sweep that takes longer than this is waiting on something: a claim that waits on another transaction's lock.
const BOUND_MS = 15000;

/** `promise`, or a failure saying `message()` once BOUND_MS pass without it. */
const within = (promise, message) => withinOrFail(promise, message, BOUND_MS);

/**
 * Two sweeps' claims in step, one side each (`side()`), so that two sweeps at once interleave whatever the machine's
 * speed: a side's nth claim starts only once the other side has started its nth, or has found nothing due. Both sides'
 * first claims are under way together, and neither side claims a second row before the other has claimed its first.
 */
export function inStep() {
  const sides = [];
  let waiting = [];
  const moved = () => {
    const woken = waiting;
    waiting = [];
    for (const wake of woken) wake();
  };
  return Object.freeze({
    side() {
      const own = { started: 0, done: false };
      sides.push(own);
      const ready = () => own.done || sides.every((side) => side === own || side.done || side.started >= own.started);
      return Object.freeze({
        /** Before each claim: counts it, and waits for the other side to have started as many. */
        async claiming() {
          own.started += 1;
          moved();
          while (!ready()) await new Promise((wake) => waiting.push(wake));
        },
        /** The side found nothing due, or stopped: the other side waits for it no more. */
        done() {
          own.done = true;
          moved();
        }
      });
    }
  });
}

/**
 * Runs one loop's claims until a claim finds nothing due, and answers the ids it claimed, in claim order. The loop is
 * the app's own; `start(watch)` starts it with its claim wrapped by `watch`, which counts the claims, records what each
 * answers (its record, or null) and, given a side of `inStep()`, keeps each claim in step with the other sweep's, so two
 * sweeps at once interleave. The loop runs as a server runs it, its first tick and the ticks its own finished work
 * starts claiming everything due; a tick of its own timer meanwhile (the Apps runner's comes every 5 s) only looks
 * again, and the claims stay the same.
 */
async function sweep(step, start) {
  const claimed = [];
  let open = 0;
  let lastError = null;
  let foundNothing = () => {};
  const nothingLeft = new Promise((resolve) => (foundNothing = resolve));
  // The sweep's last open claim ending, once the loop has drained.
  let closed = null;
  const watch = (claim) => async (...args) => {
    open += 1;
    try {
      await step?.claiming();
      const record = await claim(...args);
      if (record) claimed.push(String(record.id));
      else {
        step?.done();
        foundNothing();
      }
      return record;
    } catch (error) {
      lastError = error;
      step?.done();
      throw error;
    } finally {
      open -= 1;
      if (open === 0) closed?.();
    }
  };
  const loop = start(watch);
  try {
    await within(nothingLeft, () => `No claim came back empty within ${BOUND_MS / 1000} s: a claim waited on a lock, or failed (${lastError?.message || "no error"}).`);
  } catch (error) {
    step?.done();
    await loop.drain();
    throw error;
  }
  await loop.drain();
  // A run that finished may have started one more claim (it finds nothing); the sweep ends after it.
  if (open > 0) await within(new Promise((resolve) => (closed = resolve)), () => "A claim was still open after the loop drained.");
  return claimed;
}

/**
 * The bots' records as BotRecordsFeature owns them, on this Knex (a second pool is a second server), the bots' system
 * context, as BotsFeature declares it, and the chat rules the Apps tables' row policies read through (D-112), which
 * let the sweeps' system context through.
 * @param {import("knex").Knex} knex
 */
async function botsWork(knex) {
  const runtime = await createTestResourceRuntime({ knex });
  const resources = await runtime.own("mercbot.bots.records", [
    { resource: botRequestResource, searchSchema: REQUEST_SEARCH },
    { resource: botRoutineResource, searchSchema: ROUTINE_SEARCH },
    messageResource,
    // The bots in chats, which the chat rules read for an Apps job of a bot in a chat outside a system context.
    chatBotResource
  ]);
  return {
    runtime,
    work: createWorkRepository(resources),
    rules: createChatRules(resources),
    systemContext: runtime.declareSystemScope("mercbot.bots", "run the bots' queued work and resume their replies in every home")
  };
}

/**
 * apps.jobs as AppsFeature gives it to the bots (createAppJobs on its app_jobs handle, owned with its search entries),
 * on the same runtime, with the bots' chat rules its row policy requires. Apps' modules load only for the Apps job sweeps.
 * @param {Awaited<ReturnType<typeof createTestResourceRuntime>>} runtime
 * @param {ReturnType<typeof createChatRules>} rules
 */
async function appJobs(runtime, rules) {
  const [{ createAppJobs }, { withPlatformSearch }, { appJobResource }] = await Promise.all([
    import("../../../packages/apps/src/server/appJobs.js"),
    import("../../../packages/apps/src/server/platformTables.js"),
    import("../../../packages/apps/src/server/tableResources.js")
  ]);
  const { appJobs: handle } = await runtime.own("mercbot.apps", withPlatformSearch([appJobResource]), { requires: { records: { rules } } });
  return createAppJobs({ appJobs: handle });
}

/**
 * The routine runner's claims (packages/bots/src/server/routineRunner.js): due routines' ids in claim order.
 * @param {import("knex").Knex} knex
 * @param {{ step?: ReturnType<ReturnType<typeof inStep>["side"]> }} [options] a side of `inStep()`, beside another sweep
 */
export async function sweepRoutines(knex, { step = null } = {}) {
  const { work, systemContext } = await botsWork(knex);
  return sweep(step, (watch) =>
    startRoutineRunner({ work: { ...work, claimRoutine: watch(work.claimRoutine) }, systemContext, run: async () => {} }));
}

/**
 * The Apps job runner's claims (packages/bots/src/server/appJobRunner.js): queued jobs' ids in claim order; each claimed
 * job runs (doing nothing) and is marked done before the sweep ends.
 * @param {import("knex").Knex} knex
 * @param {{ step?: ReturnType<ReturnType<typeof inStep>["side"]> }} [options] a side of `inStep()`, beside another sweep
 */
export async function sweepAppJobs(knex, { step = null } = {}) {
  const { runtime, rules, systemContext } = await botsWork(knex);
  const jobs = await appJobs(runtime, rules);
  return sweep(step, (watch) =>
    startAppJobRunner({ jobs: { ...jobs, claimNext: watch(jobs.claimNext) }, systemContext, notices: QUIET, run: async () => {} }));
}

/**
 * The takeover claims of runs whose server stopped (D-59), on this Knex as one server's: a routine run
 * (records.work.claimStalledRoutine) and an Apps job (apps.jobs.claimStalled), each with a 90 s lease,
 * and the job's end as its runner writes it, in the job's home.
 * @param {import("knex").Knex} knex
 */
export async function stalledClaims(knex) {
  const { runtime, work, rules, systemContext } = await botsWork(knex);
  const jobs = await appJobs(runtime, rules);
  const system = { context: systemContext("run the stopped servers' runs") };
  return {
    routine: () => work.claimStalledRoutine(90, system),
    job: () => jobs.withTransaction(system, (txOptions) => jobs.claimStalled(txOptions, 90)),
    finish: (job, homeId) => jobs.finish(job, "done", { context: systemContext("app job runner").forWorkspace(String(homeId)) })
  };
}

/**
 * The bot requests' claims (packages/bots/src/server/botRequests.js runDue): each due step is claimed, in step with
 * another sweep's claims given a side of `inStep()`, then run; the asking bot's turn (the step of a request whose answer
 * came back) is answered by a turn that does nothing but record the request. Answers the requests' ids in claim order.
 * @param {import("knex").Knex} knex
 * @param {{ step?: ReturnType<ReturnType<typeof inStep>["side"]> }} [options]
 */
export async function sweepBotRequests(knex, { step = null } = {}) {
  const claimed = [];
  const { work, systemContext } = await botsWork(knex);
  const claimRequest = async (...args) => {
    try {
      await step?.claiming();
      const request = await work.claimRequest(...args);
      if (!request) step?.done();
      return request;
    } catch (error) {
      step?.done();
      throw error;
    }
  };
  const requests = createBotRequests({
    // Every bot and seat is found and nobody has a name: the steps' lookups are not what these tests pin.
    records: {
      work: { ...work, claimRequest },
      directory: { findBot: async (botId) => ({ id: String(botId), name: "A bot", color: "", shape: "", kind: "bot" }) },
      chats: {
        chatBot: async (chatBotId) => ({ id: String(chatBotId), bot_id: "0" }),
        names: async () => new Map()
      }
    },
    systemContext,
    seats: {
      seatIn: async (chatId, botId, askerId) =>
        ({ id: String(botId), chat: { id: String(chatId), archived_at: null }, chat_id: String(chatId), chat_bot_id: "0", user_id: String(askerId) }),
      readerOf: () => ({}),
      working: async () => {},
      tell: async () => {}
    },
    notices: QUIET,
    meter: { track: (_who, work) => work() },
    respond: async (_seat, { requestTurn }) => {
      claimed.push(String((requestTurn.asking || requestTurn.working).id));
      return [];
    },
    claimReply: async () => true,
    runs: { limits: { heartbeatMs: HOUR_MS }, heartbeat: async () => {}, release: async () => {} },
    background: (work) => {
      work.catch(() => {});
    }
  });
  try {
    await within(requests.runDue(), () => `The bot requests' claims did not finish within ${BOUND_MS / 1000} s: a claim waited on a lock.`);
  } finally {
    step?.done();
  }
  return claimed;
}

/**
 * Makes Apps tables in a home, as the Builder's tools do (packages/apps/src/server/registry.js createTable), in order,
 * so a link field's target table comes first. `definitions` are createTable's input ({ key, fields: [{ key, type,
 * required, target }] }); the tables' ids and fields are read over HTTP afterwards.
 * @param {import("knex").Knex} knex
 * @param {string} workspaceId
 * @param {{ type: "person", id: string, name: string }} actor
 * @param {object[]} definitions
 */
export async function createTables(knex, workspaceId, actor, definitions) {
  // The registry on the handles AppsFeature owns for it (the tables and fields, the audit trail), on this Knex, and AnyAPI
  // building the home's instance from them, as AppsFeature builds both. The tables' modules load only for this.
  const [{ loadTables }, { appFieldResource, appTableResource, auditEventResource }, { withPlatformSearch }] = await Promise.all([
    import("../../../packages/apps/src/server/tables.js"),
    import("../../../packages/apps/src/server/tableResources.js"),
    import("../../../packages/apps/src/server/platformTables.js")
  ]);
  const runtime = await createTestResourceRuntime({ knex });
  const resources = await runtime.own("mercbot.apps", withPlatformSearch([appTableResource, appFieldResource, auditEventResource]));
  const systemContext = runtime.declareSystemScope("tests.characterization", "make a home's Apps tables as the Builder's tools do");
  const inHome = (id) => ({ context: systemContext("make a home's Apps tables").forWorkspace(String(id)) });
  const anyapi = createAnyapi({ knex, notices: QUIET, loadTables: (id) => loadTables(resources, inHome(id)) });
  // Only tables are made here, which hold no home's row (createTable): no workspaces repository, and a change that
  // holds the home (changeFormula) would fail loudly rather than run unheld.
  const registry = createRegistry({ resources, anyapi, notices: QUIET, homes: null });
  for (const definition of definitions) await registry.createTable(actor, definition, inHome(workspaceId));
}

/** Removes a home's AnyAPI rows: its records and its tables' storage configuration, which belong to no home row. */
export async function dropTables(knex, workspaceId) {
  const tenant = anyapiTestables.tenantOf(workspaceId);
  await knex("any_records").where({ tenant_id: tenant }).del();
  await knex("any_resource_configs").where({ tenant_id: tenant }).del();
}

/**
 * The ids of the connected accounts a bot's turn may use (packages/integrations/src/server/accounts.js), in id order:
 * every account of its home (D-111), in any chat (R4); no route asks as a turn does.
 * @param {import("knex").Knex} knex
 * @param {{ userId: string, homeId: string }} turn
 */
export async function reachableAccountIds(knex, { userId, homeId }) {
  const { accounts, systemContext } = await integrationsAccountsOn(knex);
  // As a bot's turn asks: its model's reader, for the person who asked, in the home (records.readers.forBot).
  const scope = systemContext("a bot's turn reaches the accounts of its home");
  const context = scope.forWorkspaceUser(String(homeId), String(userId), { actorId: String(userId) });
  return (await accounts.reachable({ context })).map((account) => account.id);
}

const integrationsAccounts = new WeakMap();

/** integrations' plugin_accounts repository on `knex`, as IntegrationsFeature builds it, once per connection. */
function integrationsAccountsOn(knex) {
  if (!integrationsAccounts.has(knex)) {
    integrationsAccounts.set(knex, (async () => {
      const runtime = await createTestResourceRuntime({ knex });
      const { pluginAccounts } = await runtime.own("mercbot.integrations", [
        { resource: pluginAccountResource, searchSchema: ACCOUNT_FILTERS }
      ]);
      const systemContext = runtime.declareSystemScope("mercbot.integrations", "characterization: the accounts a bot's turn reaches");
      return { accounts: createAccounts({ pluginAccounts, systemContext }), systemContext };
    })());
  }
  return integrationsAccounts.get(knex);
}
