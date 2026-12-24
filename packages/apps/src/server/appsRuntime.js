import { appAsTemplate } from "./appAsTemplate.js";
import { createAppConnectedAccess } from "./appConnectedAccess.js";
import { createAppProposals } from "./appProposals.js";
import { createAppIcon } from "./appIcon.js";
import { createTemplateFollow } from "./templateFollow.js";
import { createApps } from "./apps.js";
import { createAppBots } from "./appBots.js";
import { createAppRemoval } from "./appRemoval.js";
import { createAppTests } from "./appTests.js";
import { createAppsRepository } from "./appsRepository.js";
import { createDataGate } from "./dataGate.js";
import { withLayerWrites } from "./layerWrites.js";
import { createLayerSchedule } from "./layerSchedule.js";
import { createHomeLayers } from "./homeLayers.js";
import { createAccountLayers } from "./accountLayers.js";
import { createHomeZone } from "./homeZone.js";
import { createPractices } from "./practice.js";
import { createRegistry } from "./registry.js";
import { createReminderSends } from "./reminders.js";
import { createRuntime } from "./runtime.js";
import { createScripts } from "./scripts.js";
import { createAppWebhooks } from "./appWebhooks.js";
import { compareWithTemplate, installTemplate, templateStatus, templateSummaries, updateFromTemplate, upgradeAppData } from "./templates.js";
import { createTableCatalog } from "./tableCatalog.js";
import { createStarterApps } from "./starterApps.js";
import { createTrial } from "./trial.js";
import { createViews } from "./views.js";
import { createWatches } from "./watches.js";

/**
 * The `mercbot.apps` capability (D-35, docs/apps-design.md): a home's tables and records behind the
 * data gate, and its apps with their scripts and watches.
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources the apps
 *   feature's handles
 * @param {import("@jskit-ai/resource-runtime/server/types").SystemContext} dependencies.systemContext AppsFeature's
 * @param {{ directory: object }} dependencies.records mercbot.bots.records: bots, and the bots in chats watches are of
 * @param {import("./types.js").Anyapi} dependencies.anyapi the homes' runtime tables
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {{ lock: Function }} dependencies.homes JSKIT's workspaces repository: the apps hold a home's row (createApps)
 * @param {() => import("./types.js").AppConnected} dependencies.connected connected apps for scripts (D-136), the bots'
 *   late capability, read at call time only
 * @param {import("@local/account/publish-check").PublishCheck | null} dependencies.publishCheck a copy's check of what a
 *   home publishes beyond itself (`mercbot.publish-check`, D-267): asked before an app's webhook takes a call and before a
 *   calendar's notice is taken; none takes every one
 * @param {import("@local/account/work-check").WorkCheck | null} [dependencies.workCheck] a copy's check of the work a
 *   home's apps start by themselves (`mercbot.work-check`, D-338): asked before each due job runs, each due reminder is sent
 *   and each turn of the layers' schedule is taken; none refuses any
 * @param {import("./types.js").AppProposals | null} dependencies.proposals a copy's way of proposing an app to BotApps
 *   (`mercbot.app-proposals`, D-300, else Mercbot's own sender, proposalSender.js); none when the copy's configuration
 *   turns proposing off, which then offers no Propose
 * @param {import("@local/account/server/types").SealedValues | null} dependencies.sealed the account's sealed values, which
 *   seal scripts' secret headers (webAccess.js); null without them
 */
export function createAppsRuntime({
  resources, systemContext, records, anyapi, notices, env, homes, connected, publishCheck, workCheck = null, proposals, sealed
}) {
  const repository = createAppsRepository(resources);
  const registry = createRegistry({ resources, anyapi, notices, homes });
  const practices = createPractices({ resources, anyapi, systemContext });
  // A cycle: scripts read and write records through the gate, and the gate runs scripts' rules
  // inside its writes; the gate is made first, so it asks for them late.
  let scripts = null;
  // The home's members, as person fields hold them: who's in the home now, and their names (two reads).
  const people = {
    activeIds: (options) => records.chats.everyoneIn(options),
    names: (ids, options) => records.chats.names(ids, options),
    // Someone's role in the home: whether they may reach a private table (D-138).
    roleOf: (userId, options) => records.chats.roleIn(userId, options),
    // The home's owners and admins, in one read: whom a private table's reminder always reaches.
    managersIn: (options) => records.chats.managersIn(options)
  };
  /** The home's people as a person field's picker lists them, by name. */
  const homePeople = async (options) => {
    const ids = (await people.activeIds(options)).map(String);
    const named = await people.names(ids, options);
    return ids.map((id) => ({ id, name: named.get(id) ?? "Someone" })).sort((a, b) => a.name.localeCompare(b.name));
  };
  /** Which of `ids` are in the home now: their own memberships read alone, never every member's (a Set of ids). */
  const membersAmong = (ids, options) => records.chats.membersAmong(ids, options);
  // Database files' writer (D-130): the files feature plugs it in at start (useRecordFiles), as it depends on apps.
  let recordFiles = null;
  /**
   * The files feature's part of record files: `{ write, remove, real }` (the file store's writeRecordFile, removeRecordFile
   * and a file's real path), `{ receive, limit }`, how an upload of one is read (recordUploads), `pdf(homeId, html,
   * target)`, how a record's document is made (D-140), and `text(homeId, path)`, how a record's file is read as text (D-143).
   */
  function useRecordFiles(impl) {
    recordFiles = impl;
  }
  // Programs on the bots' computers for scripts (D-146): the files feature plugs them in at start too (useComputer).
  let programs = null;
  /** The files feature's programs: `{ available(), run(request) }` (its shell's runProgram). */
  function useComputer(impl) {
    programs = impl;
  }
  /** How a record's upload is read: the files feature's size limit and picture check, or null before it plugs in. */
  const recordUploads = () => (recordFiles ? { receive: recordFiles.receive, limit: recordFiles.limit } : null);
  // "Today" in the home's own time zone for everything a call does with its data and screens (D-140).
  const homeZone = createHomeZone({ resources });
  const zoned = (target, names) => Object.freeze({
    ...target,
    ...Object.fromEntries(names.map((name) => [name, (ctx, ...rest) => homeZone.inHomeZone(ctx.options, () => target[name](ctx, ...rest))]))
  });
  // Write-through (D-253): a linked event's change goes to its Google or Outlook calendar first, from wherever it's made.
  // The layers' schedule (D-254) is made once the webhooks are, which take the gate, so the gate asks for it late.
  let layerSchedule = null;
  const rawGate = createDataGate({
    resources,
    repository,
    anyapi,
    registry,
    practices,
    beforeSave: (...args) => scripts.beforeSave(...args),
    beforeSaveEach: (...args) => scripts.beforeSaveEach(...args),
    people,
    recordFiles: () => recordFiles
  });
  const ZONED = ["read", "get", "getMany", "create", "createMany", "update", "updateMany", "markObsolete", "markObsoleteMany", "restore", "totals", "grandTotal", "count", "importRecords", "changeRecords", "attachFile", "makeDocument", "related", "activity"];
  const gate = zoned(withLayerWrites(rawGate, { registry, connected, systemContext, schedule: () => layerSchedule, homeZone }), ZONED);
  // The layers' own reads and writes (their schedule, D-254, and a calendar linked from a chat, D-255) go straight to the
  // gate, past the write-through they are, but in the home's time zone as every other call: a formula they work out (a
  // roll-up's filter on today()) reads the home's day.
  const layerGate = zoned(rawGate, ZONED);
  const apps = createApps({ resources, records, registry, anyapi, practices, notices, homes, homeZone });
  const icons = createAppIcon({ resources, apps, files: () => recordFiles });
  // Every app's bot to talk to (D-147): who it is, each person's chat with it, and what its turn is told of the app.
  const appBots = createAppBots({ resources, records, registry, apps, systemContext });
  // Someone's role in the home is also a script's `people.me()`'s and a rule's actor's (D-140).
  const computer = () => programs;
  // Addresses apps' scripts open for other services (D-213): their calls become records, which jobs take.
  // A copy's check of what a home publishes beyond itself (D-267) is asked before either takes a call or a notice.
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env, publishCheck });
  layerSchedule = createLayerSchedule({
    resources, gate: layerGate, registry, connected, systemContext, webhooks, homes, homeZone, publishCheck, workCheck
  });
  scripts = createScripts({
    resources,
    repository,
    systemContext,
    registry,
    gate,
    apps,
    env,
    connected,
    // The bots' directory: the app's bot (appBotOf), who a script's ai.work, computer.run and tell go to (D-136, D-146).
    directory: records.directory,
    roleOf: people.roleOf,
    sealed,
    computer,
    homeZone,
    webhooks,
    layerSchedule,
    workCheck
  });
  // Date fields' due reminders (D-334), sent through the apps' sending as notices from the home's main bot.
  const reminders = createReminderSends({
    appReminders: resources.appReminders, systemContext, registry, anyapi, sending: () => scripts.sending, homeZone,
    managersIn: people.managersIn, workCheck
  });
  const connectedAccess = createAppConnectedAccess({ resources, apps, connected });
  // The home's connected mailboxes an app's email may go from (D-137), for its owners and admins to choose.
  const connectedMailboxes = (options) => connected().mailboxes(options);
  const runtime = zoned(createRuntime({ apps, gate, scripts, practices }), ["query", "action", "linkChoices", "move"]);
  // A tryout shows the screen as its people see it, today and money in the home's (a saved test's steps are tryouts).
  const trial = zoned(createTrial({ apps, runtime, scripts }), ["tryScreen"]);
  // An app's own tests (D-175), replayed on practice data of their own: on each save, before Publish and on a template update.
  const appTests = createAppTests({ apps, trial, gate, practices });
  const views = createViews({ resources, records, systemContext, registry, apps, runtime });
  // Removing an app and bringing it back (D-149), as views are retired.
  const appRemoval = createAppRemoval({ resources, systemContext, records, apps, homeZone });
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps, records });
  const catalog = createTableCatalog({ registry, gate });
  // The home's layers as bots reach them (D-255): the linked calendars and address books, and a calendar linked from a chat.
  const homeLayers = Object.freeze({
    ...createHomeLayers({
      gate: layerGate,
      registry,
      catalog,
      connected,
      systemContext,
      schedule: layerSchedule,
      webhooks,
      homeZone
    }),
    // What the home kept of an account that goes, forgotten with it (D-315): forgetAccount(homeId, { pluginId, label }).
    ...createAccountLayers({
      anyapi, gate: layerGate, registry, connected, systemContext, schedule: layerSchedule, homeZone, auditEvents: resources.auditEvents
    })
  });
  // Someone's role, as an install that makes the home's shared records each person's own is an owner's or admin's (D-169),
  // and the home's today, which a sample's dates move on to from the day it was written for. A sample is written past the
  // layers' write-through (`layerGate`): made-up records never go to a linked calendar or address book.
  const installing = {
    registry, apps, gate, sampleGate: layerGate, catalog, scripts, connected, connectedAccess, roleOf: people.roleOf, anyapi
  };
  const installTemplateFor = (ctx, key, options) =>
    installTemplate(
      { ...installing, today: homeZone.today },
      ctx,
      key,
      options
    );
  // What the Templates tab shows of each, with the library bots it comes with (D-148, D-296, D-297), in order, each by
  // its name, colour and shape, as its face is drawn.
  const facesOf = (slugs) => slugs.map((slug) => connected().botFace(slug)).filter(Boolean);
  const templateSummariesNamed = () => templateSummaries().map((template) => ({ ...template, botFaces: facesOf(template.bots) }));
  // The home's apps made from templates and whether each is up to date; one brought up to date as a draft (D-130).
  const templateStatusFor = (options) => templateStatus({ apps }, options);
  // Someone's role, as an update with upgrades to run is an owner's or admin's (D-169).
  const updating = { registry, apps, catalog, scripts, gate, connected, appTests, roleOf: people.roleOf, anyapi };
  const updateFromTemplateFor = (ctx, slugOrId) => updateFromTemplate(updating, ctx, slugOrId);
  // What an app's template update would change, changing nothing (D-162), and what it would do to its records (D-169).
  const compareWithTemplateFor = (options, slugOrId) => compareWithTemplate({ registry, apps, scripts, gate }, options, slugOrId);
  // An app's design written out as a ready-made app's file, for proposing it to BotApps (D-300): its live scripts, and the
  // library template each of the home's bots is on, which names the bot a new app comes with.
  const proposing = { apps, appScripts: resources.appScripts, directory: records.directory };
  const appAsTemplateFor = (options, slug) => appAsTemplate(proposing, options, slug);
  // Proposing one to BotApps (D-300): checked as the repository's commit checks it, its scripts' tests on the scripts' own
  // sandbox, its bots in the library (the bots' names for their slugs, D-296), and sent through the copy's provider.
  const appProposals = createAppProposals({
    auditEvents: resources.auditEvents,
    apps,
    appAsTemplate: appAsTemplateFor,
    scriptChecks: { checkScript: scripts.checkScript, runTests: scripts.runTests },
    knowsBot: (slug) => connected().botName(slug) !== null,
    proposals
  });
  // An app's records moved by the Builder merging a fork by hand, with the upgrades' two kinds of step (D-169).
  const upgradeAppDataFor = (ctx, slugOrId, steps, how) => upgradeAppData({ apps, gate, roleOf: people.roleOf }, ctx, slugOrId, steps, how);
  // An app that follows its template takes its new version when an owner or admin says so (D-141, D-162); when its data
  // can't come along, the home's Builder takes it over (D-169).
  const templateFollow = createTemplateFollow({ resources, apps, updating, connected });
  const starterApps = createStarterApps({
    appSettings: resources.appSettings,
    appRows: resources.apps,
    installTemplate: installTemplateFor,
    apps,
    ensureTable: (ctx, key) => catalog.ensureTable(ctx, key)
  });
  // Publishing is a person's action, and an app whose tests fail isn't published (D-175, apps_tests_failing).
  const publishDraft = async (ctx, slug, { canManage = false } = {}) => {
    await appTests.mustPass(ctx, slug);
    return apps.publish(ctx.actor, slug, { canManage }, ctx.options);
  };
  /**
   * The background loop's due work besides watches (AppsFeature): the scripts' due jobs, the layers' links whose turn
   * has come (D-254), then the date fields' due reminders (D-334), each a part of its own as the loop's are (watches.js
   * start): one's failure is said in the server's log and never keeps the others from their turns. Answers whether any
   * stopped at its most, with more maybe due.
   */
  const runDue = async ({ matchChanges }) => {
    let more = false;
    const parts = [
      ["run the scripts' due jobs", () => scripts.runDue({ matchChanges })],
      ["bring the linked calendars and address books up to date", () => layerSchedule.runDue()],
      ["send the date fields' due reminders", () => reminders.runDue()]
    ];
    for (const [what, work] of parts) {
      try {
        if (await work()) more = true;
      } catch (error) {
        console.warn(`The apps' background loop couldn't ${what}; it tries again on its next turn.`, error);
      }
    }
    return more;
  };
  return Object.freeze({
    anyapi,
    registry,
    gate,
    apps,
    appBots,
    icons,
    practices,
    views,
    appRemoval,
    runtime,
    trial,
    appTests,
    publishDraft,
    watches,
    scripts,
    webhooks,
    // The layers' schedule (D-254): the background loop's runDue, and the notices route's address checks.
    layerSchedule,
    homeLayers,
    runDue,
    // Date fields' reminders (D-334): runDue(), the background loop's, and prune(), the hourly sweep's.
    reminders,
    connectedAccess,
    connectedMailboxes,
    installTemplate: installTemplateFor,
    templateSummaries: templateSummariesNamed,
    templateStatus: templateStatusFor,
    updateFromTemplate: updateFromTemplateFor,
    compareWithTemplate: compareWithTemplateFor,
    appAsTemplate: appAsTemplateFor,
    // Proposing an app to BotApps (D-300): proposeApp(ctx, slug, description), what it would send (proposalPreview),
    // whether a person may and the app's latest proposal (proposalOf), and any app's file checked as a proposal is
    // (checkTemplate).
    proposeApp: appProposals.propose,
    proposalPreview: appProposals.preview,
    proposalOf: appProposals.stateOf,
    checkTemplate: appProposals.check,
    upgradeAppData: upgradeAppDataFor,
    takeTemplateUpdate: templateFollow.takeUpdate,
    catalog,
    starterApps,
    homePeople,
    membersAmong,
    homeZone,
    useRecordFiles,
    useComputer,
    recordUploads
  });
}
