import { passedOn } from "@jskit-ai/resource-runtime/server";
import { startTestFeatures } from "@jskit-ai/resource-runtime/test";
import { testFeatureEnv, testServerEnv } from "./testEnv.mjs";
import { UsersExtensionsProvider } from "@jskit-ai/users-core/server/UsersExtensionsProvider";
import { UsersIdentityProvider } from "@jskit-ai/users-core/server/UsersIdentityProvider";
import { WorkspaceRecordsFeature } from "@jskit-ai/workspaces-core/test/WorkspaceRecordsFeature";
import { BotRecordsFeature } from "../../packages/bots/src/server/records/BotRecordsFeature.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createInternetUsage, internetLimits } from "../../packages/files/src/server/internetUsage.js";
import { createPrograms } from "../../packages/files/src/server/programs.js";
import { createShell } from "../../packages/files/src/server/shell.js";
import { createShellRuns } from "../../packages/files/src/server/shellRuns.js";
import { auditEventResource } from "../../packages/apps/src/server/tableResources.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { INTEGRATIONS_OWNS, homeDirectory, runsThisCopyOf } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";

// For a test that builds a feature's modules itself, without starting the feature and its routes: the feature's
// handles and system context on the test's own Knex, as the resource runtime gives them to the feature's setup, beside
// JSKIT's own owners of the users and workspaces tables (users.profiles, workspaces.memberships) and the bots' records
// (mercbot.bots.records), which the files', computers' and integrations' row policies read a chat's people through
// (D-112), as their features require them. The test database is the migrated one.

/**
 * Owns each feature's tables, stopped when the test ends.
 * @param {import("knex").Knex} knex the test database
 * @param {{ after: (work: () => unknown) => void }} context the test's context, for its cleanup
 * @param {Record<string, ReadonlyArray<object>>} ownsByFeature each feature's owns entries (its exported *_OWNS), by feature id
 * @returns {Promise<{
 *   profiles: import("@jskit-ai/users-core/server/types").UsersProfiles,
 *   memberships: object,
 *   records: import("../../packages/bots/src/server/types.js").BotRecords,
 *   features: Record<string, { resources: Record<string, any>, systemContext: (reason: string) => object }>
 * }>}
 */
export async function ownedHandles(knex, context, ownsByFeature) {
  const { capabilities, resources: runtime, stop } = await startTestFeatures({
    knex,
    features: [UsersIdentityProvider, UsersExtensionsProvider, WorkspaceRecordsFeature, BotRecordsFeature],
    requires: { profiles: "users.profiles", memberships: "workspaces.memberships", records: "mercbot.bots.records" },
    inputs: { "runtime.env": testFeatureEnv }
  });
  context.after(stop);
  const requires = { records: capabilities.records };
  const features = {};
  for (const [featureId, owns] of Object.entries(ownsByFeature)) {
    features[featureId] = {
      resources: await runtime.own(featureId, owns, { requires }),
      systemContext: runtime.declareSystemScope(featureId, `the ${featureId} tests' own modules, built without starting the feature`)
    };
  }
  return { profiles: capabilities.profiles, memberships: capabilities.memberships, records: capabilities.records, features };
}

/** An outside service a test reached without a stand-in for it: refused, naming where it went. */
const refused = (what) => (url) => {
  throw new Error(`A test reached ${what} ${url} with no stand-in for it: give startIntegrations connections that answer it.`);
};

/**
 * The integrations service as IntegrationsFeature builds it, on the test's Knex: `{ integrations }`. By default its
 * connections are the real ones (createConnections), as IntegrationsFeature passes them: a home's members and people
 * from the test's memberships and profiles, no one running the copy, the apps' Activity trail in the test database,
 * the server's settings `env`, and every request to an app, a sign-in server or a hub refused, naming it. A test
 * standing in for the sign-ins passes `connections`.
 * @param {import("knex").Knex} knex
 * @param {{ after: (work: () => unknown) => void }} context
 * @param {{ catalogue: ReadonlyArray<object>, connections?: object, env?: Record<string, unknown> }} options `env`, by
 *   default testServerEnv(), never the test process's whole environment
 */
export async function startIntegrations(knex, context, { catalogue, connections = null, env = testServerEnv() }) {
  const { profiles, memberships, features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS, "mercbot.apps": [auditEventResource] });
  const { resources, systemContext } = features["mercbot.integrations"];
  const { auditEvents } = features["mercbot.apps"].resources;
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const real = () => createConnections({
    resources,
    accounts,
    // No home's calendars or address books here to forget when an account goes (D-315).
    forgetSynced: async () => {},
    catalogue,
    env,
    isMember: async (homeId, userId, options) => Boolean(await memberships.findActiveByWorkspaceIdAndUserId(homeId, userId, passedOn(options))),
    runsThisCopy: runsThisCopyOf(null),
    recordActivity: (entry, options) => auditEvents.create(entry, { ...passedOn(options), returning: "none" }),
    fetch: refused("an app at"),
    hubFor: refused("a hub at"),
    bridgedSignIns: null,
    systemContext,
    ...homeDirectory({ memberships, profiles })
  });
  const integrations = createIntegrationsService({ resources, accounts, catalogue, connections: connections ?? real(), profiles, systemContext });
  return { integrations };
}

/** A meter for commands that opens every block and records nothing. */
const FREE_BLOCKS = Object.freeze({ startComputation: async () => ({ blockSeconds: 600, renew: async () => true, settle: async () => true }) });

/**
 * The bots' command line as the files feature builds it, on the test's Knex and `store`: `{ shell, programs,
 * commandOutput, inHome }` (programs: apps' programs, D-146). `inHome(homeId)` is a job's call options in one home, as a bot's tools carry them.
 * @param {import("knex").Knex} knex
 * @param {{ after: (work: () => unknown) => void }} context
 * @param {{ store: object, env?: Record<string, unknown>, limits?: object, meter?: object }} options `env`, the server's
 *   settings, by default testServerEnv() (this machine's toolbox, never the test process's whole environment); `meter`
 *   records commands' computation (D-73); by default every block is opened and nothing recorded
 */
export async function startShell(knex, context, { store, env = testServerEnv(), limits, meter = FREE_BLOCKS }) {
  const { features } = await ownedHandles(knex, context, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  const runs = createShellRuns({ shellRuns: resources.shellRuns, systemContext });
  const internet = createInternetUsage({
    internetDays: resources.internetDays,
    internetMinutes: resources.internetMinutes,
    systemContext,
    limits: internetLimits(env)
  });
  return {
    shell: createShell({ store, runs, env, meter, internet, ...(limits ? { limits } : {}) }),
    // Apps' programs (D-146), on the same meter and internet.
    programs: createPrograms({ env, meter, internet }),
    commandOutput: runs.commandOutput,
    inHome: (homeId) => ({ context: systemContext("a bot's tools, in the home their turn runs in").forWorkspace(String(homeId)) })
  };
}
