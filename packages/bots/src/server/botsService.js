import { personName } from "@local/homes/server/personName";
import { createAppAiWork } from "./appAiWork.js";
import { writeSkillFromDemo } from "./botWriting.js";
import { createBackgroundWork } from "./backgroundWork.js";
import { createChatMembers } from "./chatMembers.js";
import { createRoomInvites } from "./roomInvites.js";
import { createOnboarding } from "./onboarding.js";
import { createChatTurns } from "./chatTurns.js";
import { createChatRoutines } from "./chatRoutines.js";
import { createRecurringTasks } from "./recurringTasks.js";
import { createBotKnowledge } from "./botKnowledge.js";
import { createBotNotes } from "./botNotes.js";
import { createCommonKnowledge } from "./commonKnowledge.js";
import { createRoomsMemory } from "./roomsMemory.js";
import { createBotList } from "./botList.js";
import { createBotTemplates } from "./botTemplates.js";
import { createBotSettings } from "./botSettings.js";
import { createBotArchive } from "./botArchive.js";
import { createBotTeams } from "./botTeams.js";
import { createBotLibrary } from "./botLibrary.js";
import { createBotPlans } from "./botPlans.js";
import { createTemplateDrafts, wordsWith, writeWith } from "./templateDrafts.js";
import { createHandOverNotes, writeNoteWith } from "./handOverNotes.js";
import { createBotTeaching } from "./botTeaching.js";

/**
 * The bots service (`mercbot.bots`): the home's bots and its chats, and everything said and done in them (D-112),
 * composed from one factory per concern: the chats and their members (chatMembers.js), the welcome chat's steps
 * (onboarding.js), the turns (chatTurns.js: messages, replies, cards, requests, goals, routines and background runs),
 * the Team page's surfaces (the bot list, templates, settings, archive, teams, the Library, knowledge, Add bots'
 * plans, drafted templates), the routines lists (chatRoutines.js) and teaching (botTeaching.js). Every read and write
 * goes through mercbot.bots.records and the other owners' capabilities with the call's options; background work
 * (requests, goals, routines, Apps tasks, resumed replies) runs as a job for one person in its home, from the bots'
 * system context.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records: the bots' tables
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context (BotsFeature's systemScope)
 * @param {{ findById: (userId: string, options: object) => Promise<object | null> }} dependencies.profiles users.profiles
 * @param {{ findById: (workspaceId: string, options: object) => Promise<object | null> }} dependencies.workspaces the workspaces' records
 * @param {Parameters<typeof createRoomInvites>[0]["workspaceInvites"]} [dependencies.workspaceInvites] workspaces.core's
 *   invitations' records, which an invitation into a room is checked against (roomInvites.js)
 * @param {import("@local/account/server/types").Account} dependencies.account mercbot.account: saved logins, the meter's spend
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {import("./types.js").ChatModel} dependencies.model the chat model every bot call uses
 * @param {import("./types.js").Approvals} dependencies.approvals
 * @param {import("@local/account/server/types").Meter} dependencies.meter
 * @param {import("@local/computer/server/types").Computer} dependencies.computer
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {import("@local/integrations/server/types").Integrations} dependencies.integrations
 * @param {import("@local/files/server/types").Files} dependencies.files
 * @param {import("@local/apps/server/types").Apps} dependencies.apps
 * @param {import("./types.js").HomeTones} dependencies.tones the home's tone (D-276)
 * @param {Pick<import("@local/account/server/types").PersonCountries, "countryOf" | "saveCountry">} dependencies.countries each person's
 *   country, which each turn's state note says and set_preferences changes as them
 * @param {import("./types.js").TemplateLinks} dependencies.templateLinks the templates links open
 *   (`mercbot.template-links`, or NO_TEMPLATE_LINKS)
 * @param {typeof import("./botAgent.js").generateReply} [dependencies.reply] a bot's reply in a chat (the turns')
 * @param {((text: string, record: string) => Promise<string[]>) | null} [dependencies.checkClaims] the final-reply check, or null
 * @param {(lines: string[]) => Promise<object>} [dependencies.writeSkill] the skill a demonstration teaches
 * @param {(system: string, messages: Array<{ role: string, content: string }>) => Promise<string>} [dependencies.writeTemplate]
 *   the model's answer to one call drafting a template
 * @param {(system: string, messages: Array<{ role: string, content: string }>) => Promise<string>} [dependencies.writePlan]
 *   the model's answer to one call suggesting bots (D-109)
 * @param {(system: string, messages: Array<{ role: string, content: string }>) => Promise<string>} [dependencies.writeNote]
 *   the model's answer to the one call writing a hand-over note, for Continue with others (D-114)
 * @param {(system: string, content: string) => Promise<string>} [dependencies.writeMemory] replaces a digest's model call (D-113)
 * @param {{ record: (failure: object) => void }} dependencies.failures the server's record of unexpected failures
 *   (`fastify.failures`, D-312), which a reply's failure goes to
 */
export function createBotsService({
  records,
  systemContext,
  profiles,
  workspaces,
  workspaceInvites,
  account,
  env,
  model,
  approvals,
  meter,
  computer,
  notices,
  integrations,
  files,
  apps,
  tones,
  countries,
  templateLinks,
  reply,
  checkClaims,
  writeSkill = (lines) => writeSkillFromDemo(model, lines),
  writeTemplate = writeWith(model),
  writePlan = wordsWith(model),
  writeNote = writeNoteWith(model),
  writeMemory,
  failures
}) {
  // One queue of work left running after a request answers (summaries, teaching, indexing): drain waits for all of it.
  const background = createBackgroundWork();
  // Each bot's rooms memory of the home's public chats (D-113): in every turn's state note, and refreshed in the
  // background on every server.
  const roomsMemory = createRoomsMemory({
    records,
    systemContext,
    workspaces,
    model,
    meter,
    background,
    write: writeMemory
  });
  // Chats and their members (D-112, R2): the chat routes' service, and every chat a turn answers with.
  // Archiving a chat pauses its work with the turns' pauseWork; the turns are made after, as they answer with these chats.
  // A deleted public chat's bots forget it (O23).
  const chats = createChatMembers({
    records,
    notices,
    computer,
    systemContext,
    pauseWork: (...args) => turns.pauseWork(...args),
    forget: (botIds, options) => roomsMemory.forget({ botIds }, options)
  });
  // Someone new invited into the home from a room joins the room as they join the home (J10).
  const roomInvites = createRoomInvites({ records, chats, systemContext, workspaceInvites });
  // The home's common knowledge (D-113): every bot reads it in every turn; Settings lists it.
  const commonKnowledge = createCommonKnowledge({ records });
  // Each bot's notes (D-305): every turn of the bot reads those its chat may; its card lists them.
  const botNotes = createBotNotes({ records });
  // The welcome chat's steps and a new bot's greeting (B): the turns tell it of messages and answers in such a chat.
  const onboarding = createOnboarding({ records, chats, model, meter, notices, workspaces, systemContext, tones, integrations });
  // What each bot knows (D-107): its Details section, and what its turns keep in mind and search.
  const knowledge = createBotKnowledge({ records, files, meter, env, systemContext });
  // AI work apps' scripts queue (D-136): batches for a bot and pictures, done as their person, through the meter.
  const appAiWork = createAppAiWork({ model, meter, records, apps, files, env, systemContext });
  const turns = createChatTurns({
    records,
    systemContext,
    profiles,
    account,
    env,
    model,
    approvals,
    meter,
    computer,
    notices,
    integrations,
    files,
    apps,
    knowledge,
    roomsMemory,
    commonKnowledge,
    botNotes,
    chats,
    background,
    onboarding,
    tones,
    countries,
    // Left out (undefined), each takes the turns' own default: the agent's reply, and its claims check.
    reply,
    checkClaims,
    failures,
    // Bots changed as the person when they ask (manage, hireTools.js), through Team's and the bot card's own: late-bound,
    // as they're made below, after the turns.
    botChanges: {
      updateBot: (...args) => settings.updateBot(...args),
      archiveBot: (...args) => archive.archiveBot(...args),
      unarchiveBot: (...args) => archive.unarchiveBot(...args),
      addKnowledge: (...args) => knowledge.add(...args)
    },
    // The homes a person belongs to, which manage's go_to takes them to (placeTools.js).
    homesOf: (userId) => workspaces.listForUserId(String(userId), { context: systemContext("list the homes a person can go to") })
  });
  // A sign-in finishing on this server marks the connect follow-ups it reaches, as it is saved, and starts them here.
  integrations.connections.whenConnected(turns.connectFollowUps.connected);

  // The Team page: the home's bots, made from templates or described, changed, archived, in teams, and what they made.
  const botList = createBotList({ records, apps, notices, tones });
  const templates = createBotTemplates({ records, profiles, integrations, env, templateLinks, botList, apps });
  const settings = createBotSettings({ records, computer, notices, tellHome: botList.tellHome, listedBot: botList.listedBot });
  const archive = createBotArchive({
    records,
    apps,
    notices,
    pauseWork: turns.pauseWork,
    tellHome: botList.tellHome,
    listedBot: botList.listedBot
  });
  const teams = createBotTeams({ records, botList, templates, onboarding, notices });
  const library = createBotLibrary({ records, apps, files });
  // Add bots' suggestions (D-109): what the home has, and the chat model's plan.
  const plans = createBotPlans({ records, workspaces, meter, write: writePlan });
  // A template drafted from a bot reads the newest summary of the person's own direct chat with it (never a chat with others).
  const drafts = createTemplateDrafts({ records, meter, summaryOf: turns.summaryOf, write: writeTemplate });
  // Continue with others (D-114): the hand-over note a direct chat's bot writes for the new chat.
  const notes = createHandOverNotes({ records, meter, write: writeNote });
  const routines = createChatRoutines({ records });
  const recurringTasks = createRecurringTasks({ records, routines, apps, meter, systemContext });
  // Teaching a bot on its computer in a chat (C): a recording, then the skill it teaches.
  const teaching = createBotTeaching({ records, computer, integrations, notices, background, writeSkill });

  /**
   * A change of the home's people (BotsFeature, as members join and leave): who joined is seated in its everyone chat
   * and who left is out of its chats (chatMembers.js homeChanged, R2), and the routines and watches they made there
   * pause, with a line in each chat, since they ran as them (R4), and apps' jobs no longer run as them (D-136); who
   * joined by an invitation into a room is then in that room, added by who invited them (roomInvites.js, J10).
   * @param {string} homeId
   */
  async function homeChanged(homeId) {
    const changed = await chats.homeChanged(homeId, { leaving: (userId, home) => pauseWhatTheyMade(userId, homeId, home) });
    await roomInvites.joinInvitedRooms(homeId);
    return changed;
  }

  // All of it or none, so a failure leaves it to the next change, with its line.
  async function pauseWhatTheyMade(userId, homeId, home) {
    const name = personName(await profiles.findById(userId, home)) || "Someone";
    await records.chats.withTransaction(home, async (txOptions) => {
      await turns.pauseMadeBy({ userId, homeId }, {
        text: "Paused: its maker left",
        detail: (paused) => `${name} left the home, so the ${paused} they made paused.`
      }, txOptions);
      // Apps' jobs that ran as them use no connected apps until someone switches each off and on again (D-136).
      await apps.scripts.forgetPerson(userId, txOptions);
    });
  }

  /**
   * The person's Making apps chat with a bot (the owner, 19 Dec 2026), made on first use, as its page shows it: Create an
   * app's, when the home's Builder is its main bot.
   */
  async function makingApps(botId, options) {
    return chats.get((await turns.makingApps(String(botId), options)).id, options);
  }

  return Object.freeze({
    chats,
    roomInvites,
    homeChanged,
    // A chat's own routes (registerRoutes.js `bots.chat.*`): the turns', the welcome chat's, routines' and teaching's.
    chat: Object.freeze({
      ...turns.chat,
      welcome: onboarding.welcome,
      advanceOnboarding: onboarding.advance,
      chooseName: onboarding.chooseName,
      routinesIn: routines.routinesIn,
      routinesOf: routines.routinesOf,
      switchRoutine: routines.switchRoutine,
      deleteRoutine: routines.deleteRoutine,
      recurringTasks: recurringTasks.list,
      startTeaching: teaching.startTeaching,
      stopTeaching: teaching.stopTeaching
    }),
    makingApps,
    skillsFor: turns.skillsFor,
    answerOnce: turns.answerOnce,
    // The start every home's bots' requests share (D-274), which the warm-ups send.
    sharedStart: turns.sharedStart,
    cancelRequest: turns.cancelRequest,
    // The background loops' (botLoops.js).
    compaction: turns.compaction,
    requests: turns.requests,
    goals: turns.goals,
    discussions: turns.discussions,
    startResumer: turns.startResumer,
    resumeStalled: turns.resumeStalled,
    handOverReplies: turns.handOverReplies,
    holdEnding: turns.holdEnding,
    connectFollowUps: turns.connectFollowUps,
    runRoutine: turns.runRoutine,
    runAppTask: turns.runAppTask,
    runAppAiWork: appAiWork.run,
    drain: background.drain,
    knowledge: Object.freeze({
      list: knowledge.list,
      read: knowledge.read,
      add: knowledge.add,
      change: knowledge.change,
      remove: knowledge.remove,
      retry: knowledge.retry,
      runDue: knowledge.indexer.runDue,
      start: knowledge.indexer.start
    }),
    // A bot's rooms memory, on its card (D-113); the refreshes' loop (botLoops.js); and forgetting, for a removal
    // another feature makes (a chat's or a bot's), which names the bots or the chats.
    roomsMemory: Object.freeze({
      roomsMemoryOf: roomsMemory.roomsMemoryOf,
      forget: roomsMemory.forget,
      runDue: roomsMemory.runner.runDue,
      start: roomsMemory.runner.start
    }),
    // A bot's notes, on its card (D-305).
    botNotes: Object.freeze({
      list: botNotes.list,
      remove: botNotes.remove
    }),
    // The home's common knowledge, in Settings (D-113).
    commonKnowledge: Object.freeze({
      list: commonKnowledge.list,
      count: commonKnowledge.count,
      remove: commonKnowledge.remove
    }),
    listBots: botList.listBots,
    listedBot: botList.listedBot,
    createBot: templates.createBot,
    templateGallery: templates.templateGallery,
    templateChecks: templates.templateChecks,
    templateDetails: templates.templateDetails,
    addFromTemplate: templates.addFromTemplate,
    changeTemplate: templates.changeTemplate,
    instructionsOf: templates.instructionsOf,
    homeTemplates: templates.homeTemplates,
    homeTemplate: templates.homeTemplate,
    editHomeTemplate: templates.editHomeTemplate,
    deleteHomeTemplate: templates.deleteHomeTemplate,
    updateBot: settings.updateBot,
    deleteBot: settings.deleteBot,
    archiveBot: archive.archiveBot,
    unarchiveBot: archive.unarchiveBot,
    teamFor: teams.teamFor,
    addTeam: teams.addTeam,
    addBots: teams.addBots,
    appBot: teams.appBot,
    proposeBots: plans.propose,
    draftTemplate: drafts.draftTemplate,
    handOverNote: notes.handOverNote,
    library: library.library,
    pinnedIn: library.pinnedIn,
    pinItem: library.pinItem,
    deletePage: library.deletePage,
    search: library.search
  });
}
