// readable-check: allow no-direct-knex - infrastructure: AnyAPI keeps each home's runtime tables (the ones people define while the app runs, which no table resource describes) on the app's Knex
import { defineFeature } from "@jskit-ai/kernel/server/features";
import { claimsSharedWork } from "@local/account/server-role";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { createAnyapi } from "./anyapi.js";
import { createAppsRepository } from "./appsRepository.js";
import { createAppsRuntime } from "./appsRuntime.js";
import { refuseBodyType, registerRoutes } from "./registerRoutes.js";
import { registerProposalRoutes } from "./proposalRoutes.js";
import { proposalProvider } from "./proposalSender.js";
import { createAppJobs } from "./appJobs.js";
import { createAppCatalogue } from "./appCatalogue.js";
import { createHomePurge } from "./homePurge.js";
import { withPlatformSearch } from "./platformTables.js";
import { TABLE_RESOURCES } from "./tableResources.js";
import { loadTables } from "./tables.js";
import { webAccessColumn } from "./webAccess.js";
import { createPictureTickets, pictureTicketHook } from "./pictureTickets.js";
import { createScreenPictures } from "./screenPictures.js";
import { drawDraftScreen } from "./draftPictures.js";

// Apps (D-35, docs/apps-design.md): mini-apps built by bots on one AnyAPI database per home (D-36).
const AppsFeature = defineFeature({
  id: "mercbot.apps",
  domain: "apps",
  // The apps tables (tableResources.js), with the filters platformTables.js declares; the runtime tables are AnyAPI's.
  owns: withPlatformSearch(TABLE_RESOURCES),
  // The watch loop, due scripts, date fields' due reminders, the pruning of scripts' old runs, finished app jobs and past
  // reminders, and the sweep of unused practice copies of drafts run over every home; a deleted account's homes' records go
  // with it (D-314); a new home starts with its owner's currency (D-337).
  systemScope: "check app watches, run due scripts, send date fields' due reminders, prune old script runs, finished app jobs and past reminders, clear unused practice copies of drafts in every home, delete the apps' records of the homes a deleted account owned, and give a new home its owner's currency",
  requires: {
    records: "mercbot.bots.records",
    http: "runtime.http",
    database: "runtime.database",
    fastify: "runtime.fastify",
    notices: "mercbot.notices",
    env: "runtime.env",
    uploads: "runtime.uploads",
    // A home's row, held while its apps are changed, in the order its delete takes it (createApps' holdHome).
    workspaces: "workspaces",
    // Where account.deleting tells of a deleted account, whose homes' records go with it (D-314).
    events: "runtime.events",
    // What a home gets as it's made (homes' homeCreated.js): its currency, its owner's preferred one, read from their
    // settings.
    homeCreated: "mercbot.home-created",
    userSettings: "users.settings"
  },
  optional: {
    // The app's configuration: whether its ready-made apps come from a repository (`appsCatalogue`, D-216).
    config: "runtime.config",
    // A copy's check of what a home publishes beyond itself (D-267): its apps' webhooks and its calendars' notices.
    publishCheck: "mercbot.publish-check",
    // A copy's check of the work a home's apps start by themselves (D-338): its apps' jobs, date fields' reminders and
    // linked calendars' and address books' turns.
    workCheck: "mercbot.work-check",
    // A copy's way of proposing an app to BotApps (D-300): a copy that provides one files it with its own GitHub key. Without one,
    // Mercbot's own sender posts it to the configured proposals address (proposalSender.js).
    proposals: "mercbot.app-proposals",
    // The account's sealed values, which seal scripts' secret headers for their row (webAccess.js); without them none is kept.
    account: "mercbot.account",
    // The server's sign-in and its people's profiles, which sign a Builder's look in as its person with a one-off session
    // (draftPictures.js); without them a Builder's look isn't drawn.
    authService: "auth.service",
    profiles: "users.profiles",
    // The cookies a server's pages also ask for, beside a sign-in's (a person's own copy's key, D-81).
    pictureCookies: "mercbot.picture-cookies"
  },
  // Connected apps for scripts (D-136): the bots' tools for one person, from a feature that itself requires apps.
  late: {
    connectedApps: "mercbot.app-connected"
  },
  provides: {
    apps: "mercbot.apps"
  },
  /**
   * @param {object} capabilities
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {import("@jskit-ai/database-runtime/server/types").RuntimeDatabase} capabilities.database
   * @param {import("@jskit-ai/kernel/server/types").RuntimeFastify} capabilities.fastify
   * @param {import("@local/notices/server/types").Notices} capabilities.notices
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} capabilities.env
   * @param {import("@jskit-ai/uploads-runtime/server/types").RuntimeUploads} capabilities.uploads a record's file or picture, uploaded
   * @param {import("@jskit-ai/workspaces-core/server/types").WorkspacesRepository} capabilities.workspaces
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEvents} capabilities.events where account.deleting tells of a
   *   deleted account
   * @param {{ step: (work: (created: { workspace: object, owner: object }, options: object) => Promise<void>) => void }} capabilities.homeCreated
   *   steps run as a home is made, in the making's transaction
   * @param {import("@jskit-ai/users-core/server/types").UsersSettings} capabilities.userSettings the people's settings
   * @param {import("./types.js").AppConnected} capabilities.connectedApps late: read at call time, never here
   * @param {import("@local/account/publish-check").PublishCheck | null} capabilities.publishCheck a copy's check of what a
   *   home publishes beyond itself (D-267); none in Mercbot itself
   * @param {import("@local/account/work-check").WorkCheck | null} capabilities.workCheck a copy's check of the work a
   *   home's apps start by themselves (D-338); none in Mercbot itself
   * @param {import("./types.js").AppProposals | null} capabilities.proposals a copy's way of proposing an app to BotApps
   *   (D-300), which wins over Mercbot's own sender; none in Mercbot itself
   * @param {import("@local/account/server/types").Account | null} capabilities.account whose sealed values seal scripts'
   *   secret headers
   * @param {import("@jskit-ai/auth-core/server/types").AuthService | null} capabilities.authService
   * @param {import("@jskit-ai/users-core/server/types").UsersProfiles | null} capabilities.profiles
   * @param {{ cookies: () => object[] } | null} capabilities.pictureCookies
   */
  async setup(capabilities) {
    const { resources, systemContext, records, http, database, fastify, notices, env, uploads, workspaces, events } = capabilities;
    const { homeCreated, userSettings } = capabilities;
    const { config = {}, publishCheck = null, workCheck = null } = capabilities;
    // The copy's own way of proposing, else Mercbot's sender to `appProposals.address` (D-300), or none when that is null.
    const provided = capabilities.proposals ?? null;
    const proposals = proposalProvider({ provided, config, env, fetch: globalThis.fetch, log: fastify.log });
    // Each home's AnyAPI declares its runtime tables from the home's registry, whoever asks first.
    const anyapi = createAnyapi({
      knex: database.knex,
      notices,
      loadTables: (workspaceId) => loadTables(resources, { context: systemContext("build a home's runtime tables").forWorkspace(workspaceId) })
    });
    const connected = () => capabilities.connectedApps;
    const sealed = capabilities.account?.sealed ?? null;
    sealed?.addColumn(webAccessColumn(resources, systemContext));
    const apps = createAppsRuntime({
      resources, systemContext, records, anyapi, notices, env, homes: workspaces, connected, publishCheck, workCheck, proposals, sealed
    });
    const reports = createAppsRepository(resources);
    // A home's apps' records, which no foreign key ties to it (D-314): a deleted account's homes' go as it goes.
    const homePurge = createHomePurge({
      anyapi,
      workspaces,
      options: Object.freeze({ context: systemContext("delete the apps' records of the homes a deleted account owned") })
    });
    events.register(homePurge.accountDeleting);
    // A new home's apps show money in its owner's preferred currency until its owners or admins choose another.
    homeCreated.step(async ({ workspace, owner }, options) => {
      const settings = await userSettings.findByUserId(owner.id, passedOn(options));
      const inHome = { ...passedOn(options), context: systemContext("give a new home its owner's currency").forWorkspace(String(workspace.id)) };
      await apps.homeZone.startCurrency(settings?.currencyCode, inHome);
    });
    // app_jobs: queued by apps (queueTask), claimed by the bots' app job runner in its system context, and finished
    // ones past their months pruned here (Q14).
    const jobs = createAppJobs({ appJobs: resources.appJobs });
    // The ready-made apps from their own repository when the configuration names one (D-216, amended): each app read as
    // it is opened, the list as the gallery is, a refused one told in the log; its bots must be in the library (D-296).
    const warn = (message, details) => fastify.log.warn(details, message);
    const catalogue = createAppCatalogue({ config, env, warn, knowsBot: (slug) => connected().botName(slug) !== null });
    // Only a web server that is serving checks watches (D-15, D-131); on shutdown it finishes the
    // claim in hand (D-19).
    let watchLoop = null;
    fastify.addHook("onListen", async () => {
      if (!claimsSharedWork(env)) return;
      watchLoop = apps.watches.start({
        prune: async () => {
          await apps.scripts.prune();
          await jobs.prune({ context: systemContext("prune finished app jobs") });
          await apps.reminders.prune();
          await apps.practices.sweep();
        },
        // The scripts' due jobs, then the layers' links whose turn has come (D-254), each its own part: each may leave
        // more for soon, and one that fails never keeps the other from its turn.
        also: () => apps.runDue({ matchChanges: apps.watches.matchChanges }),
        notices
      });
    });
    // Live streams close first, so pages reconnect to another server (D-19).
    const streams = new Set();
    fastify.addHook("preClose", async () => {
      for (const stream of streams) stream.end();
      // The loop runs only on a server that started listening, as above.
      if (watchLoop) await watchLoop.drain(10000);
      await apps.scripts.close();
      catalogue.close();
    });
    // Draft screens as pictures (D-334): drawn by this server's own browser, whose page a one-time ticket signs in.
    const tickets = createPictureTickets();
    const pictures = Object.freeze({ ...createScreenPictures({ env }), tickets });
    // drawDraft(ctx, ask) is a draft's screen drawn whole (draftPictures.js), for app_try's look as for the route.
    const { authService = null, profiles = null, pictureCookies = null } = capabilities;
    const pageCookies = pictureCookies ? pictureCookies.cookies : () => [];
    const signIns = authService && profiles ? { authService, profiles, workspaces, pageCookies } : null;
    const drawing = Object.freeze({ apps: apps.apps, screenPictures: pictures, server: fastify.server, signIns });
    const drawDraft = (ctx, ask) => drawDraftScreen(drawing, ctx, ask);
    const screenPictures = Object.freeze({ ...pictures, drawDraft });
    fastify.addHook("onRequest", pictureTicketHook(tickets));
    registerRoutes(http, { appsRuntime: apps, notices, streams, uploads, catalogue, screenPictures });
    registerProposalRoutes(http, { appsRuntime: apps });
    refuseBodyType(fastify);
    return {
      apps: Object.freeze({
        anyapi: apps.anyapi,
        registry: apps.registry,
        gate: apps.gate,
        apps: apps.apps,
        // Every app's bot to talk to (D-147): botChat(slug, options), and forTurn(appId, options), what its bot's turn
        // is told of the app (its name, guide and brief).
        appBots: apps.appBots,
        // An app's picture and colour (D-141): set(actor, app, { icon, color }, options).
        icons: apps.icons,
        practices: apps.practices,
        // Draft screens as pictures (D-334): available(), draw({ url, width }), the one-time tickets their pages sign in
        // with (pictureTickets.js: issue({ cookie, path, draft }) and take) and drawDraft(ctx, { home, slug, screen,
        // params, width, cookie, person }), a draft's screen drawn whole (draftPictures.js), signed in by a person's own
        // cookies or, for a Builder's look, as `person` by a one-off session.
        screenPictures,
        // The home's layers (D-255): stateLine(options), the bots' line about linked calendars and address books;
        // calendarChoices(ctx, userId) and linkCalendar(ctx, userId, chosen), a calendar linked from a chat; and
        // forgetAccount(homeId, { pluginId, label }), what was kept through a connected account that goes (D-315).
        layers: apps.homeLayers,
        views: apps.views,
        // Removing an app and bringing it back (D-149): remove(person, slug, options), removed(options) and
        // bringBack(person, slug, options), `person` the caller's { actor, canManage }.
        appRemoval: apps.appRemoval,
        runtime: apps.runtime,
        trial: apps.trial,
        // An app's own tests (D-175): run(ctx, { slug, only?, tests? }) on practice data of their own, and the rest of what Publish
        // asks of them; publishDraft(ctx, slug, { canManage }) is Publish, refused while a test fails.
        appTests: apps.appTests,
        publishDraft: apps.publishDraft,
        watches: apps.watches,
        scripts: apps.scripts,
        // Date fields' reminders (D-334): runDue(), which the background loop runs every minute, and prune().
        reminders: apps.reminders,
        // The home's time zone for its apps (D-140), which "today" is in: zoneOf(options).
        homeZone: apps.homeZone,
        installTemplate: apps.installTemplate,
        templateSummaries: apps.templateSummaries,
        templateStatus: apps.templateStatus,
        updateFromTemplate: apps.updateFromTemplate,
        // What an app's template update would change, changing nothing (D-162): compareWithTemplate(options, slug).
        compareWithTemplate: apps.compareWithTemplate,
        // An app's live design written out as a ready-made app's file, for proposing it to BotApps (D-300), none of the
        // home's records: appAsTemplate(options, slug) answers { template, kind, improves }.
        appAsTemplate: apps.appAsTemplate,
        // A ready-made app's file checked as a home's proposal is (D-300), for a copy's own proposals address taking one
        // from another copy: checkTemplate(template) answers each problem in words, none when it passes.
        checkTemplate: apps.checkTemplate,
        // An app's records moved with an upgrade's steps, all or nothing, for an owner or admin (D-169):
        // upgradeAppData(ctx, slug, steps, { dryRun }).
        upgradeAppData: apps.upgradeAppData,
        // An app that follows its template takes its update, when an owner or admin says so (D-162):
        // takeTemplateUpdate(slug, actor, options).
        takeTemplateUpdate: apps.takeTemplateUpdate,
        // The shared tables' catalog (D-130): a home's shared tables, made once and reused.
        catalog: apps.catalog,
        // The files feature plugs in here at start: it writes records' files to the home's Database files (D-130).
        useRecordFiles: apps.useRecordFiles,
        // And its programs on the bots' computers, which scripts run with computer.run (D-146).
        useComputer: apps.useComputer,
        // How an upload of a record's file is read ({ receive, limit }, or null before the files feature plugs in).
        recordUploads: apps.recordUploads,
        // app_jobs: queued by apps (queueTask), claimed by the bots' app job runner in its system context.
        jobs,
        // The home's Activity trail, for what other features record there (an unlinked copy, D-31): an
        // entry `{ actor, via, action, changes }` in the call's home; recordEach writes several in one statement.
        activity: Object.freeze({
          record: (entry, options) => resources.auditEvents.create(entry, { ...passedOn(options), returning: "none" }),
          recordEach: (entries, options) => resources.auditEvents.createMany(entries, { ...passedOn(options), returning: "none" })
        }),
        // Reads over every home the call's options reach (a system context's): the apps a person made, with their
        // homes, and how many public apps each home has.
        acrossHomes: Object.freeze({
          madeBy: (userId, limit, options) => reports.appsMadeBy(userId, limit, passedOn(options)),
          publicCounts: (workspaceIds, options) => reports.publicAppsByHome(workspaceIds, passedOn(options))
        })
      })
    };
  }
});

export { AppsFeature };
