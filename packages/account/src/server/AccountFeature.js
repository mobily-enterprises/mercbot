// readable-check: allow no-direct-knex - infrastructure: hands the database connection to retention.js, which makes, archives and drops the usage tables' partitions
import { defineFeature } from "@jskit-ai/kernel/server/features";
import { VAULT_SEARCH, createAccountService } from "./accountService.js";
import { createLocalKeeper } from "./localKeeper.js";
import { openBaoKeeperFrom } from "./openBaoKeeper.js";
import { createSealedUpkeep } from "./sealedUpkeep.js";
import { createSealedValues } from "./sealedValues.js";
import { VAULT_HOME_KEY_SEARCH, createVaultKeys } from "./vaultKeys.js";
import { createMediaGuard } from "./mediaCheck.js";
import { createMeter, logAiFailure, logUntrackedCalls } from "./meter.js";
import { registerRoutes } from "./registerRoutes.js";
import { createReports } from "./reports.js";
import { createRetention } from "./retention.js";
import { claimsSharedWork } from "./serverRole.js";
import { createSpending } from "./spending.js";
import { USAGE_FILTERS, createTaskRuns, createUsageRecorder } from "./usage.js";
import { createWarmUpLedger } from "./warmUpLedger.js";
import {
  computerDayResource,
  usageDailyResource,
  usageEventResource,
  usageJobResource,
  usageMonthlyResource,
  usageTaskDailyResource,
  vaultFingerprintResource,
  vaultHomeKeyResource,
  vaultItemResource
} from "./tableResources.js";

/** The tables the account feature owns, with their search entries. */
export const ACCOUNT_OWNS = Object.freeze([
  { resource: vaultItemResource, searchSchema: VAULT_SEARCH },
  { resource: vaultHomeKeyResource, searchSchema: VAULT_HOME_KEY_SEARCH },
  { resource: vaultFingerprintResource },
  { resource: usageEventResource, searchSchema: USAGE_FILTERS.usageEvents },
  { resource: usageDailyResource, searchSchema: USAGE_FILTERS.usageDaily },
  { resource: usageMonthlyResource, searchSchema: USAGE_FILTERS.usageMonthly },
  { resource: usageTaskDailyResource, searchSchema: USAGE_FILTERS.usageTasksDaily },
  { resource: computerDayResource, searchSchema: USAGE_FILTERS.computerDays },
  { resource: usageJobResource, searchSchema: USAGE_FILTERS.usageJobs }
]);

/** How often every server keeps the usage tables: makes their partitions ahead, and archives and drops old ones. */
const UPKEEP_MS = 60 * 60 * 1000;

// The account menu (D-16, D-17): spending and the Vault. What work uses, from any package (D-73), is recorded
// through the meter provided here: by Mercbot's own recorder (usage.js), with what each call cost at its provider, or
// by a copy built on Mercbot that records it its own way (`mercbot.usage-recorder`), which then also answers what a
// home has spent. The AI providers' failures go to `mercbot.provider-failures` when a feature provides it, and to the server
// log otherwise. A photo the Vault reads is checked first by a copy that checks pictures (`mercbot.media-check`, D-90).
// Each home's Vault key is locked by a copy's own key keeper (`mercbot.vault-keeper`, D-264), else by OpenBao when its
// five settings are given (openBaoKeeper.js, D-285), else by Mercbot's own under MERCBOT_VAULT_KEY. The same keeper
// keeps every other secret Mercbot seals (`account.sealed`, sealedValues.js): each value under a key of its own that the
// keeper locks, bound to its row; the packages that seal add their columns, which the upkeep keeps sealed as the keeper
// in use seals now.
const AccountFeature = defineFeature({
  id: "mercbot.account",
  domain: "account",
  owns: ACCOUNT_OWNS,
  systemScope:
    "record what every piece of work uses for whoever's bot and home it was, add up a home's and a goal's spending, archive and drop old usage, and read a person's Vault logins for a bot's turn acting for them",
  requires: {
    records: "mercbot.bots.records",
    http: "runtime.http",
    uploads: "runtime.uploads",
    env: "runtime.env",
    database: "runtime.database",
    fastify: "runtime.fastify",
    profiles: "users.profiles"
  },
  optional: {
    aiFailures: "mercbot.provider-failures",
    usageRecorder: "mercbot.usage-recorder",
    copyRunners: "mercbot.copy-runners",
    mediaCheck: "mercbot.media-check",
    vaultKeeper: "mercbot.vault-keeper"
  },
  provides: {
    account: "mercbot.account",
    meter: "mercbot.meter",
    // Provided so the shutdown hook can stop the sweeps, and the files feature can keep the usage archive in the files
    // bucket (D-91).
    sweeps: "mercbot.account.sweeps"
  },
  /**
   * @param {object} capabilities
   * @param {{ directory: { botMaker: (botId: string, options: object) => Promise<{ madeBy: string | null, workspaceId: string, name: string } | null> } }} capabilities.records mercbot.bots.records
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {import("@jskit-ai/uploads-runtime/server/types").RuntimeUploads} capabilities.uploads
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} capabilities.env
   * @param {import("@jskit-ai/database-runtime/server/types").RuntimeDatabase} capabilities.database
   * @param {import("@jskit-ai/kernel/server/types").RuntimeFastify} capabilities.fastify
   * @param {import("@jskit-ai/users-core/server/types").UsersProfiles} capabilities.profiles
   * @param {import("./types.js").AiFailures | null} capabilities.aiFailures where the AI providers' failures are kept
   * @param {import("./types.js").UsageRecorder | null} capabilities.usageRecorder a copy's own recording of what work uses
   * @param {{ runsThisCopy: (userId: string, options: object) => Promise<boolean> } | null} capabilities.copyRunners whom a
   *   copy names as its runners
   * @param {import("./types.js").MediaCheck | null} capabilities.mediaCheck how a copy checks pictures before they're used (D-90)
   * @param {import("./types.js").VaultKeeper | null} capabilities.vaultKeeper a copy's own keeper of homes' Vault keys (D-264)
   * @param {Record<string, any>} capabilities.resources this feature's handles
   * @param {(reason: string) => object} capabilities.systemContext
   */
  async setup({
    records, http, uploads, env, database, fastify, profiles, aiFailures, usageRecorder, copyRunners, mediaCheck, vaultKeeper, resources,
    systemContext
  }) {
    const keeper = vaultKeeper || openBaoKeeperFrom(env);
    const localKeeper = createLocalKeeper(env);
    const vaultKeys = createVaultKeys({ resources, keeper, localKeeper, env, systemContext });
    const sealedValues = createSealedValues({ keeper, localKeeper, env });
    const sealedUpkeep = createSealedUpkeep({ sealedValues, usageJobs: resources.usageJobs, systemContext });
    const sealed = Object.freeze({ ...sealedValues, addColumn: sealedUpkeep.addColumn });
    const account = createAccountService({ resources, env, copyRunners, vaultKeys, sealed });
    const recorder = usageRecorder || createUsageRecorder({ resources, systemContext, directory: records.directory });
    const spending = usageRecorder?.spending || {
      ...createSpending({ resources, systemContext }),
      ...createReports({ resources, systemContext, profiles })
    };
    const archivedColumns = usageRecorder?.archivedColumns ?? [];
    // The files bucket's working copy (D-91), which the files feature hands over once it has one (useFilesSync).
    let filesSync = null;
    const retention = createRetention({ resources, systemContext, env, knex: database.knex, archivedColumns, filesSync: () => filesSync });
    const meter = createMeter({ recorder, recordError: aiFailures ? aiFailures.record : logAiFailure });
    // Each AI call outside tracked work charges no home, and says so in the server's log, naming its caller.
    logUntrackedCalls(fastify.log);
    // A recurring task's runs are counted here, whoever records what they use (D-132).
    const taskRuns = createTaskRuns({ resources, systemContext });
    registerRoutes(http, { account, spending, uploads, track: meter.track, media: createMediaGuard(mediaCheck) });
    // Every serving web server keeps the usage tables (D-15), every hour and once at start so their partitions are
    // there; a failure is logged and tried again next time. A computers server leaves them to the web servers (D-131).
    const timers = [];
    // The same upkeep moves homes' Vault keys to the keeper in use, locks them again after its key is rotated, and seals
    // again under its home's key each Vault value sealed before home keys (D-264), and seals again every other sealed
    // value not sealed as the keeper in use seals now (sealedUpkeep.js), a bounded batch each time, on the one web server
    // that claims the hour.
    const upkeep = () => Promise.all([
      retention.sweep().catch((error) => console.warn("Keeping the usage tables failed; the next sweep tries again.", error)),
      vaultKeys.upkeep()
        .catch((error) => console.warn(`Moving the Vault's keys failed; the next sweep tries again. ${error?.message || error}`)),
      sealedUpkeep.upkeep()
        .catch((error) => console.warn(`Sealing values again failed; the next sweep tries again. ${error?.message || error}`))
    ]);
    fastify.addHook("onListen", () => {
      if (!claimsSharedWork(env)) return;
      upkeep();
      const timer = setInterval(upkeep, UPKEEP_MS);
      timer.unref();
      timers.push(timer);
    });
    return {
      account,
      meter: Object.freeze({
        track: meter.track,
        currentMeter: meter.currentMeter,
        counting: meter.counting,
        startComputerTime: meter.startComputerTime,
        startComputation: meter.startComputation,
        countTaskRun: taskRuns.countRun,
        taskCosts: spending.tasks,
        spentSince: recorder.spentSince,
        pausedMessage: recorder.pausedMessage,
        estimateNano: recorder.estimateNano,
        // Whether real work warmed a provider's prompt cache lately, and a warm-up's turn, once across servers (D-274).
        warmUps: createWarmUpLedger({ resources, systemContext })
      }),
      sweeps: Object.freeze({
        stop() {
          for (const timer of timers.splice(0)) clearInterval(timer);
        },
        /** Keeps the usage archive in the files bucket (D-91): the files feature's working copy, or null without one. */
        useFilesSync(sync) {
          filesSync = sync;
        }
      })
    };
  },
  async shutdown(_dependencies, { outputs }) {
    outputs.sweeps.stop();
  }
});

export { AccountFeature };
