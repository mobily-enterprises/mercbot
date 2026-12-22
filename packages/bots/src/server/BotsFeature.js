import { defineFeature } from "@jskit-ai/kernel/server/features";
import { claimsSharedWork } from "@local/account/server-role";
import { createApprovals, matchRules } from "./approvals.js";
import { createBotLoops } from "./botLoops.js";
import { createBotsService } from "./botsService.js";
import { NO_TEMPLATE_LINKS } from "./botTemplates.js";
import { LIBRARY } from "./templates.js";
import { createAppConnected } from "./appConnected.js";
import { createAppEvents } from "./appEvents.js";
import { createBuilderTakeover } from "./builderTakeover.js";
import { createAppMessages } from "./appMessages.js";
import { botsMeter, createChatModel } from "./model.js";
import { registerRoutes } from "./registerRoutes.js";
import { useAddedSkills } from "./skills.js";
import { useAddedActions } from "./assistantTools.js";
import { createWarmUps } from "./warmUp.js";

// Bots, their conversations and their background work (D-8).
const BotsFeature = defineFeature({
  id: "mercbot.bots",
  domain: "bots",
  requires: {
    records: "mercbot.bots.records",
    // People's names and addresses, and the home's name, in what a bot is told.
    profiles: "users.profiles",
    workspaces: "workspaces",
    // Its invitations' records (repositories.workspaceInvites): an invitation into a room is checked against them.
    workspacesCore: "workspaces.core",
    http: "runtime.http",
    fastify: "runtime.fastify",
    events: "runtime.events",
    computer: "mercbot.computer",
    notices: "mercbot.notices",
    integrations: "mercbot.integrations",
    files: "mercbot.files",
    apps: "mercbot.apps",
    meter: "mercbot.meter",
    account: "mercbot.account",
    push: "push.core",
    env: "runtime.env",
    // The home's tone (D-276): every chat turn's state note says it, the welcome chat sets it, Team shows each bot's.
    tones: "mercbot.homes.tones",
    // Each person's country, which every turn's state note says for its person, so the bot leans local.
    countries: "mercbot.account.countries"
  },
  // The templates links open, beside Mercbot's own, skills beside Mercbot's, and actions of manage beside its own (what
  // the person asks Mercbot to tell them): a copy built on Mercbot may keep them and add them (types.js TemplateLinks,
  // AddedSkill and AddedAction).
  optional: {
    templateLinks: "mercbot.template-links",
    addedSkills: "mercbot.added-skills",
    addedActions: "mercbot.added-actions",
    // The app's configuration: whether its AI providers' prompt caches are kept warm (`aiWarmUp`, D-274).
    config: "runtime.config"
  },
  // Requests between bots, goal rounds, routines, Apps tasks and replies left part-way are claimed
  // across every home, then each runs as a job for its person in its own home.
  systemScope: "run the bots' queued work and resume their replies in every home; seat a home's people in its chats as they join and leave, pausing what someone who left made; tell people of events from the apps they connected",
  provides: {
    bots: "mercbot.bots",
    // The bots' background loops, which drain as the server stops, before its computers are put away (D-19).
    botLoops: "mercbot.bot-loops",
    // Connected apps for apps' scripts (D-136): the bots' own tools for one person, which apps read late.
    appConnected: "mercbot.app-connected"
  },
  /**
   * @param {object} capabilities
   * @param {import("./types.js").BotRecords} capabilities.records
   * @param {(reason: string) => object} capabilities.systemContext the bots' system context (systemScope)
   * @param {import("@jskit-ai/users-core/server/types").UserProfilesRepository} capabilities.profiles
   * @param {import("@jskit-ai/workspaces-core/server/types").WorkspacesRepository} capabilities.workspaces
   * @param {{ repositories: { workspaceInvites: object } }} capabilities.workspacesCore workspaces.core
   * @param {import("@local/account/server/types").Account} capabilities.account
   * @param {import("@jskit-ai/push-core/server/types").Push} capabilities.push push-core's (D-262)
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {import("@jskit-ai/kernel/server/types").RuntimeFastify & { failures: { record: (failure: object) => void } }} capabilities.fastify
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEvents} capabilities.events
   * @param {import("@local/computer/server/types").Computer} capabilities.computer
   * @param {import("@local/notices/server/types").Notices} capabilities.notices
   * @param {import("@local/integrations/server/types").Integrations} capabilities.integrations
   * @param {import("@local/files/server/types").Files} capabilities.files
   * @param {import("@local/apps/server/types").Apps} capabilities.apps
   * @param {import("@local/account/server/types").Meter} capabilities.meter
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} capabilities.env
   * @param {import("./types.js").HomeTones} capabilities.tones the home's tone (D-276)
   * @param {import("@local/account/server/types").PersonCountries} capabilities.countries each person's country
   * @param {import("./types.js").TemplateLinks | null} capabilities.templateLinks
   * @param {ReadonlyArray<import("./types.js").AddedSkill> | null} capabilities.addedSkills
   * @param {ReadonlyArray<import("./types.js").AddedAction> | null} capabilities.addedActions
   * @param {{ aiWarmUp?: { enabled?: boolean } } | null} capabilities.config the app's configuration
   */
  async setup({
    records,
    systemContext,
    profiles,
    workspaces,
    workspacesCore,
    account,
    push,
    http,
    fastify,
    events,
    computer,
    notices,
    integrations,
    files,
    apps,
    meter,
    env,
    tones,
    countries,
    templateLinks,
    addedSkills,
    addedActions,
    config
  }) {
    useAddedSkills(addedSkills ?? []);
    useAddedActions(addedActions ?? []);
    const model = createChatModel(env);
    // A copy whose AI isn't set up starts no bot work, and each bot says why (botsMeter).
    const botMeter = botsMeter(meter, env);
    const approvals = createApprovals({ policies: records.policies, match: (rules, action) => matchRules(model, rules, action, botMeter) });
    const bots = createBotsService({
      records,
      systemContext,
      profiles,
      workspaces,
      workspaceInvites: workspacesCore.repositories.workspaceInvites,
      account,
      env,
      model,
      approvals,
      meter: botMeter,
      computer,
      notices,
      integrations,
      files,
      apps,
      tones,
      countries,
      templateLinks: templateLinks ?? NO_TEMPLATE_LINKS,
      // The server's record of unexpected failures (D-312): a reply's failure goes there under its sorry's reference.
      failures: fastify.failures
    });
    const botLoops = createBotLoops({ records, systemContext, notices, files, apps, computer, bots, push, workspaces });
    // Events from the apps that tell of them (D-265) reach their person as a message from the home's main bot.
    const appEvents = createAppEvents({ records, systemContext, notices });
    const appStreams = integrations.connectors.streams;
    // Only a web server claims the bots' work (D-131): a computers server, which has none of their AI, would answer it
    // "this copy's AI isn't set up". The same servers hold the apps' event streams.
    // The providers' prompt caches kept warm with the start every home's bots share (D-274), on the servers that claim
    // shared work, once across them: off unless the configuration turns it on.
    const warmUps = createWarmUps({ env, config, meter, sharedStart: bots.sharedStart, log: fastify.log });
    fastify.addHook("onListen", () => {
      if (!claimsSharedWork(env)) return;
      botLoops.start();
      warmUps.start();
      appStreams?.start(appEvents.deliver).catch((error) => console.warn(`Starting the apps' event streams failed; the next sweep tries again: ${error?.message || error}`));
    });
    // Shutting down (D-19): the event streams are handed over, so another server takes them at its next sweep.
    fastify.addHook("preClose", async () => {
      warmUps.stop();
      await appStreams?.drain(5000);
    });
    // Shutting down (D-19): the bots hand their turns over and drain before their computers are put away
    // (serveComputers), so no turn is cut off by its computer going away; then live streams close so pages reconnect
    // elsewhere.
    computer.beforePutAway(() => botLoops.drain(20000));
    const streams = new Set();
    fastify.addHook("preClose", async () => {
      for (const stream of streams) stream.end();
    });
    // A home's people changing (JSKIT tells with the home's id alone) seats whoever joined in its everyone chat and takes
    // whoever left out of its chats (R2), on the server that made the change; a failure is caught up at the next change.
    events.register({
      id: "mercbot.bots.chat-members",
      matches: (event) => event.type === "entity.changed" && event.source === "workspace" && event.entity === "member",
      handle: (event) =>
        bots.homeChanged(String(event.entityId)).catch((error) =>
          console.warn("Seating a home's people in its chats failed; it catches up at the home's next change of people.", error))
    });
    registerRoutes(http, { bots, approvals, notices, meter: botMeter, records, streams });
    // Apps' scripts use connected apps through the bots' tools (D-136), and their jobs and public forms send (D-137).
    const appConnected = Object.freeze({
      ...createAppConnected({ integrations, profiles, env, records, apps, approvals, meter: botMeter }),
      ...createAppMessages({ records, integrations, env, systemContext, notices }),
      // The bot a ready-made app comes with (D-144), made in the home or the one it has.
      appBot: bots.appBot,
      // A library bot's name by its slug, or null: what a ready-made app's tile says it comes with (D-296).
      botName: (slug) => LIBRARY.get(String(slug))?.name ?? null,
      // A library bot's face by its slug, or null: what a ready-made app's tile draws for each bot it comes with.
      botFace: (slug) => {
        const bot = LIBRARY.get(String(slug));
        return bot ? { slug: bot.slug, name: bot.name, color: bot.color, shape: bot.shape } : null;
      },
      // The Builder takes over an app update whose records couldn't come along (D-169), in its chat for the app.
      ...createBuilderTakeover(bots.chat)
    });
    return { bots, botLoops, appConnected };
  }
});

export { BotsFeature };
