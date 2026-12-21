import { defineFeature } from "@jskit-ai/kernel/server/features";
import { isStagingOrProduction } from "@jskit-ai/kernel/shared/support/appEnvironment";
import { claimsSharedWork } from "@local/account/server-role";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { personName } from "@local/homes/server/personName";
import { ACCOUNT_FILTERS, createAccounts } from "./accounts.js";
import { createFeedPositions } from "./feedPositions.js";
import { loadCatalogue } from "./catalogue.js";
import { SIGN_IN_STATE_FILTERS, createConnections } from "./connections.js";
import { createConnectorStreams } from "./connectorStreams.js";
import { WATCH_FILTERS, createConnectorWatches } from "./connectorWatches.js";
import { CONNECTOR_APP_FILTERS, connectionPoint } from "./connector.js";
import { createAccountDeletingWithdrawal } from "./accountDeleting.js";
import { createDepartures } from "./departures.js";
import { ACTION_SWITCH_FILTERS, SKILL_FILTERS, createIntegrationsService } from "./integrationsService.js";
import { PROVIDERS, createOAuth } from "./oauth.js";
import { registerRoutes } from "./registerRoutes.js";
import { REVOCATION_FILTERS } from "./revocations.js";
import { createSednaCredentials } from "./sednaCredentials.js";
import { cappedFetch, createDavCredentials } from "./davCredentials.js";
import { createEmailCredentials } from "./emailCredentials.js";
import { firstMembers } from "./homePeopleRepository.js";
import { createIcsCredentials } from "./icsCredentials.js";
import { CREDENTIAL_TEST_FILTERS, testCredentials } from "./credentials.js";
import { publicFetch, publicHost } from "@local/account/public-address";
import { SEALED_COLUMN_SEARCH } from "@local/account/vault-crypto";
import { integrationsColumns } from "./sealedAt.js";
import {
  TABLE_RESOURCES,
  bridgeLinkResource,
  connectorAppResource,
  connectorWatchResource,
  credentialTestResource,
  oauthStateResource,
  pluginAccountPersonResource,
  pluginAccountFeedResource,
  pluginAccountResource,
  pluginRevocationResource,
  pluginActionsOffResource,
  userSkillResource
} from "./tableResources.js";

/**
 * Outside staging and production only (APP_ENV, D-87): the Test Preview's stand-in Google Drive
 * (tests/support/fakeDrive.mjs, D-80) at MERCBOT_TEST_GOOGLE_DRIVE_URL is Google's sign-in for connected accounts too,
 * so an account there is renewed and signed in to again without Google. It is signed in to with this copy's own Google
 * app, as Google is (credentials in oauth.js), which the stand-in checks as Google does: without one nothing is renewed,
 * and one it doesn't know is refused invalid_client. Otherwise nothing changes.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function standInGoogle(env) {
  const url = String(env.MERCBOT_TEST_GOOGLE_DRIVE_URL || "").trim();
  if (!url || isStagingOrProduction(env)) return {};
  const google = {
    ...PROVIDERS.google,
    server: { issuer: url, authorization_endpoint: `${url}/authorize`, token_endpoint: `${url}/token` },
    whoami: { ...PROVIDERS.google.whoami, url: `${url}/oauth2/v3/userinfo` }
  };
  return { providers: { ...PROVIDERS, google }, oauthClient: createOAuth({ env, insecure: true }) };
}

/**
 * The apps connected with API credentials (D-93), by the kind plugin.json names. Outside staging and production only
 * (APP_ENV, D-87), the Test Preview's stand-in Sedna (tests/support/fakeSedna.mjs) at MERCBOT_TEST_SEDNA_URL answers
 * for every tenant instead of <tenant>.sednanetwork.com. Otherwise Sedna is always Sedna.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
function credentialKinds(env) {
  const url = String(env.MERCBOT_TEST_SEDNA_URL || "").trim();
  // A DAV server is the person's to name: reached at public addresses only, unless a test copy runs a stand-in on this
  // machine (MERCBOT_TEST_LOCAL_SERVERS, outside staging and production only).
  const local = Boolean(String(env.MERCBOT_TEST_LOCAL_SERVERS || "").trim()) && !isStagingOrProduction(env);
  const davFetch = cappedFetch(publicFetch(local));
  return {
    sedna: createSednaCredentials({ standIn: url && !isStagingOrProduction(env) ? url : "" }),
    caldav: createDavCredentials({ service: "caldav", fetch: davFetch }),
    carddav: createDavCredentials({ service: "carddav", fetch: davFetch }),
    ics: createIcsCredentials({ fetch: davFetch }),
    // Mail servers are the person's to name too: a test copy's stand-ins on this machine only with MERCBOT_TEST_LOCAL_SERVERS.
    email: createEmailCredentials({ connecting: local ? { resolve: (host) => publicHost(host, true) } : {} })
  };
}

/**
 * The call's home's people as Connect apps reads them, each `{ id, name, email }`, a person's sign-in address, and the
 * person of the home who signs in with an address: whom an app connected with the home's API credentials matches to its
 * users (D-93, appPeople.js). Each read asks for the people it uses, never every member of the home: `firstPeople(limit)`
 * the first by id and how many the home has (`{ people, total }`), `peopleAmong(ids)` those of `ids` in the home. JSKIT
 * confirms an address before it is a person's.
 * @param {{ memberships: import("@jskit-ai/workspaces-core/server/types").WorkspacesMemberships,
 *   profiles: import("@jskit-ai/users-core/server/types").UsersProfiles }} capabilities
 */
export function homeDirectory({ memberships, profiles }) {
  const homeOf = (options) => options.context?.workspace?.id;
  /** The people of `ids`, in that order, as Connect apps shows them. */
  const named = async (ids, options) => {
    if (!ids.length) return [];
    const byId = new Map((await profiles.listByIds(ids, passedOn(options))).map((user) => [String(user.id), user]));
    return ids.filter((id) => byId.has(id)).map((id) => ({ id, name: personName(byId.get(id)), email: String(byId.get(id).email || "") }));
  };
  return {
    firstPeople: async (limit, options) => {
      const { ids, total } = await firstMembers(memberships, homeOf(options), limit, options);
      return { people: await named(ids, options), total };
    },
    peopleAmong: async (userIds, options) => {
      const homes = await memberships.listActiveWorkspaceIdsByUserIdsAmong(userIds, [homeOf(options)], passedOn(options));
      return named([...homes].filter(([, among]) => among.length).map(([id]) => id), options);
    },
    emailOf: async (userId, options) => String((await profiles.findById(userId, passedOn(options)))?.email || ""),
    memberWithEmail: async (email, options) => {
      const person = await profiles.findByEmail(email, passedOn(options));
      const homeId = options.context?.workspace?.id;
      const member = person && await memberships.findActiveByWorkspaceIdAndUserId(homeId, person.id, passedOn(options));
      return member ? String(person.id) : null;
    }
  };
}

/**
 * Whether someone runs this copy (`mercbot.copy-runners`, D-84): who may link it to a hub (D-31), which is every home's.
 * Without copy runners, nobody.
 * @param {{ runsThisCopy: (userId: string, options: object) => Promise<boolean> } | null} copyRunners
 * @returns {(userId: string, options: object) => Promise<boolean>}
 */
export function runsThisCopyOf(copyRunners) {
  return async (userId, options) => Boolean(copyRunners) && Boolean(await copyRunners.runsThisCopy(String(userId), passedOn(options)));
}

/**
 * The catalogue with what this copy's configuration says of the apps each person reaches at their own address (D-265,
 * `connectorAddresses`: by app, a `fromName` that makes an address of a bare name and the `example` the form shows), so
 * a copy whose people all use one host lets them give only their name there.
 * @param {import("./catalogue.js").Catalogue} catalogue
 * @param {Record<string, { fromName?: string, example?: string }>} [addresses]
 */
export function withAddresses(catalogue, addresses = {}) {
  return catalogue.map((plugin) => {
    const given = plugin.mcp?.address && addresses[plugin.id];
    if (!given) return plugin;
    const address = { ...plugin.mcp.address };
    if (typeof given.fromName === "string" && given.fromName.includes("{name}")) address.fromName = given.fromName;
    if (typeof given.example === "string" && given.example.trim()) address.example = given.example.trim();
    return { ...plugin, mcp: { ...plugin.mcp, address } };
  });
}

/**
 * The connection point a person gives for an app each person reaches at their own address (D-265, connector.js
 * connectionPoint): plain http only for a test copy's stand-ins on its own machine (MERCBOT_TEST_LOCAL_SERVERS,
 * outside staging and production), as for DAV servers.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function addressOfFor(env) {
  const local = Boolean(String(env.MERCBOT_TEST_LOCAL_SERVERS || "").trim()) && !isStagingOrProduction(env);
  return (plugin, typed) => connectionPoint(plugin, typed, { local });
}

/** How often a web server tries again the withdrawals a provider refused or didn't answer (D-315). */
const REVOCATIONS_EVERY_MS = 60 * 60 * 1000;

/** Each owned table's search entries, by resource. */
const OWNS_ENTRIES = new Map([
  [pluginAccountResource, { searchSchema: ACCOUNT_FILTERS }],
  // The picks of anyone no longer in the home, which their departure forgets (departures.js).
  [pluginAccountPersonResource, { searchSchema: { userIdNot: ACCOUNT_FILTERS.userIdNot } }],
  [pluginAccountFeedResource, { searchSchema: { userIdNot: ACCOUNT_FILTERS.userIdNot } }],
  [oauthStateResource, { searchSchema: SIGN_IN_STATE_FILTERS }],
  // This copy's link to a hub, whose sealed token the re-seal upkeep walks (sealedAt.js).
  [bridgeLinkResource, { searchSchema: SEALED_COLUMN_SEARCH }],
  [pluginActionsOffResource, { searchSchema: ACTION_SWITCH_FILTERS }],
  // The registrations a removal of accounts at people's own addresses forgets at once (D-265).
  [connectorAppResource, { searchSchema: CONNECTOR_APP_FILTERS }],
  // The watches of the accounts whose streams a server holds (D-265).
  [connectorWatchResource, { searchSchema: WATCH_FILTERS }],
  // An account's tests of its typed credentials, the ones older than the window going as the next is made (D-257).
  [credentialTestResource, { searchSchema: CREDENTIAL_TEST_FILTERS }],
  // The keys a provider refused or didn't answer withdrawing, tried again when due (D-315, revocations.js).
  [pluginRevocationResource, { searchSchema: REVOCATION_FILTERS }],
  // A person's own skills reach the model only in a private chat whose one person they are (the bots' rule, D-112).
  [userSkillResource, { rowPolicy: ({ requires, ...args }) => requires.records.rules.personalRule(args), searchSchema: SKILL_FILTERS }]
]);

/** The tables the integrations feature owns, with their search entries. */
export const INTEGRATIONS_OWNS = Object.freeze(
  TABLE_RESOURCES.map((resource) => (OWNS_ENTRIES.has(resource) ? { resource, ...OWNS_ENTRIES.get(resource) } : resource))
);

// Connect apps (D-31, D-33, D-111): the catalogue, the apps on each home's list and the home's accounts of each, signing
// them in, and this copy's side of the bridge between copies of Mercbot. When a home's people change, the accounts of
// anyone no longer in it go (departures.js). A feature that lends this copy's sign-ins to other copies provides
// `mercbot.integrations.bridged-sign-ins`.
const IntegrationsFeature = defineFeature({
  id: "mercbot.integrations",
  domain: "integrations",
  owns: INTEGRATIONS_OWNS,
  systemScope:
    "finish provider sign-ins, which no one is signed in to; act on a person's own wishes, switches and skills for a job; withdraw the accounts of someone no longer in a home, and of a deleted account; try again the withdrawals a provider refused; count app demand; pace each connected account's requests to its app; hold each connected account's event stream on one server",
  requires: {
    records: "mercbot.bots.records",
    http: "runtime.http",
    fastify: "runtime.fastify",
    env: "runtime.env",
    events: "runtime.events",
    profiles: "users.profiles",
    memberships: "workspaces.memberships",
    // The homes a deleted account owned, whose accounts go with it (D-315).
    workspaces: "workspaces",
    apps: "mercbot.apps",
    // A change of an account's watches, told to the server holding its stream (D-265).
    notices: "mercbot.notices"
  },
  optional: {
    // The app's configuration: how people give the address of an app each reaches at their own (D-265).
    config: "runtime.config",
    bridgedSignIns: "mercbot.integrations.bridged-sign-ins",
    // Who runs this copy (D-84), who alone may link it to a hub (D-31).
    copyRunners: "mercbot.copy-runners",
    // The account's sealed values, which seal accounts' keys bound to their rows under the key keeper in use; without it
    // nothing can be sealed, so no app can be connected.
    account: "mercbot.account"
  },
  provides: {
    integrations: "mercbot.integrations"
  },
  /**
   * @param {object} capabilities
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {import("@jskit-ai/kernel/server/types").RuntimeFastify} capabilities.fastify where the hourly round of kept
   *   withdrawals starts and stops (D-315)
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} capabilities.env
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEvents} capabilities.events
   * @param {import("@jskit-ai/users-core/server/types").UsersProfiles} capabilities.profiles
   * @param {import("@jskit-ai/workspaces-core/server/types").WorkspacesMemberships} capabilities.memberships
   * @param {import("@jskit-ai/workspaces-core/server/types").WorkspacesRepository} capabilities.workspaces the homes a
   *   deleted account owned
   * @param {import("@local/apps/server/types").Apps} capabilities.apps whose Activity trail records an unlink (D-31) and
   *   the accounts that went with someone who left (D-111), and whose layers forget what an account that goes kept (D-315)
   * @param {import("./types.js").BridgedSignIns | null} capabilities.bridgedSignIns the bridge connections this copy
   *   lends its sign-ins to, if a feature keeps them
   * @param {{ runsThisCopy: (userId: string, options: object) => Promise<boolean> } | null} capabilities.copyRunners who
   *   runs this copy, who alone may link it to a hub (D-31, D-84)
   * @param {import("@local/account/server/types").Account | null} capabilities.account whose sealed values seal accounts'
   *   secrets
   * @param {Record<string, any>} capabilities.resources this feature's handles
   * @param {(reason: string) => object} capabilities.systemContext
   */
  async setup(capabilities) {
    const { http, fastify, env, events, profiles, memberships, workspaces, apps, notices, bridgedSignIns, resources } = capabilities;
    const { systemContext, copyRunners = null } = capabilities;
    // Nothing sealed without the account's sealed values: apps then can't be connected, as without any key keeper.
    const sealed = capabilities.account?.sealed ?? null;
    for (const column of sealed ? integrationsColumns(resources, systemContext) : []) sealed.addColumn(column);
    // An optional capability no feature provides comes as null.
    const config = capabilities.config ?? {};
    const catalogue = withAddresses(await loadCatalogue(), config.connectorAddresses);
    const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
    const kinds = credentialKinds(env);
    const pluginOf = (pluginId) => catalogue.find((entry) => entry.id === pluginId) || null;
    const connections = Object.freeze({
      ...createConnections({
        resources,
        accounts,
        catalogue,
        env,
        isMember: async (homeId, userId, options) =>
          Boolean(await memberships.findActiveByWorkspaceIdAndUserId(homeId, userId, passedOn(options))),
        runsThisCopy: runsThisCopyOf(copyRunners),
        recordActivity: (entry, options) => apps.activity.record(entry, options),
        bridgedSignIns: bridgedSignIns || null,
        sealedValues: sealed,
        credentialKinds: kinds,
        systemContext,
        // What a home's calendars and address books linked through an account kept of it goes with the account (D-315).
        forgetSynced: (account, homeId) => apps.layers.forgetAccount(homeId, account),
        ...homeDirectory({ memberships, profiles }),
        ...standInGoogle(env)
      }),
      // Typed credentials tested with their app, nothing saved: an Email account's Test button (plan item 14).
      testCredentials: (accountId, body, options) => {
        const parts = { accounts, pluginOf, credentialKinds: kinds, tests: resources.credentialTests, systemContext };
        return testCredentials(parts, accountId, body, options);
      },
      // Where each person last read an app's events feed (D-225): Sedna's, for their recent mail.
      ...createFeedPositions({ accounts, feeds: resources.pluginAccountFeeds })
    });
    // The event streams of the apps that tell of events (D-265), held by the web servers the bots start them on.
    const watches = createConnectorWatches({ watches: resources.connectorWatches, notices, systemContext, accounts });
    const streams = createConnectorStreams({
      accounts, watches, notices, catalogue, connectorStream: connections.connectorAccounts.stream, systemContext
    });
    // An account just connected has its stream taken at once on the server it connected on, if that one holds streams.
    accounts.whenConnected((connection) => (streams.streams(connection.pluginId) ? () => streams.sweep().then(() => {}) : undefined));
    const integrations = createIntegrationsService({
      resources, accounts, catalogue, connections, profiles, systemContext, streams, watches, addressOf: addressOfFor(env)
    });
    const departures = createDepartures({
      accounts,
      connections,
      links: resources.pluginAccountPeople,
      feeds: resources.pluginAccountFeeds,
      activeMemberIds: (homeId, options) => memberships.activeMemberIds(homeId, passedOn(options)),
      namesOf: integrations.namesOf,
      appName: integrations.appName,
      recordActivities: (entries, options) => apps.activity.recordEach(entries, options),
      systemContext
    });
    // JSKIT tells of a home's people changing (workspace.member.remove among them) with the home's id alone.
    events.register({
      id: "mercbot.integrations.departures",
      matches: (event) => event.type === "entity.changed" && event.source === "workspace" && event.entity === "member",
      handle: (event) =>
        departures.withdrawDeparted(String(event.entityId)).catch((error) =>
          console.warn("Removing the accounts of someone who left a home failed; they go at the home's next change of people.", error))
    });
    // A deleted account's connected accounts are withdrawn before the database deletes them with it (D-315).
    events.register(createAccountDeletingWithdrawal({
      accounts,
      connections,
      workspaces,
      options: Object.freeze({ context: systemContext("withdraw the accounts of a deleted account, and of the homes it owned") })
    }));
    // Every serving web server tries the kept withdrawals every hour, and once at start, each key claimed by one (D-15).
    const retryRevocations = () => connections.retryRevocations()
      .catch((error) => console.warn(`Trying the kept withdrawals again failed; the next round tries again. ${error?.message || error}`));
    let revocationsTimer = null;
    fastify.addHook("onListen", () => {
      if (!claimsSharedWork(env)) return;
      retryRevocations();
      revocationsTimer = setInterval(retryRevocations, REVOCATIONS_EVERY_MS);
      revocationsTimer.unref();
    });
    fastify.addHook("preClose", () => {
      clearInterval(revocationsTimer);
    });
    registerRoutes(http, { integrations, accounts, catalogue, env });
    return { integrations };
  }
});

export { IntegrationsFeature };
