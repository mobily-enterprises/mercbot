import { defineFeature } from "@jskit-ai/kernel/server/features";
import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";
import { createRuns, createGoals, createSummaries } from "@jskit-ai/agent-runtime/server";
import { AGENT_TABLE_RESOURCES, lookingRuns } from "./agentTables.js";
import { createArchiveRepository } from "./archiveRepository.js";
import { createBotRepository } from "./botRepository.js";
import { CHAT_INVITE_SEARCH, createChatInviteRepository } from "./chatInviteRepository.js";
import { chatReaders, createChatRepository, membersAmong, severalIn } from "./chatRepository.js";
import { createCallerReaders } from "./recordRows.js";
import { createBotDirectory } from "./directory.js";
import { COMMON_KNOWLEDGE_SEARCH, createCommonKnowledgeRepository } from "./commonKnowledgeRepository.js";
import { FOLLOW_UP_SEARCH, createFollowUpRepository } from "./followUpRepository.js";
import { GITHUB_REPO_SEARCH, createGithubRepoRepository } from "./githubRepoRepository.js";
import { createHomeTemplateRepository } from "./homeTemplateRepository.js";
import { KNOWLEDGE_PART_SEARCH, KNOWLEDGE_SEARCH, createKnowledgeRepository } from "./knowledgeRepository.js";
import { createMakerRepository } from "./makerRepository.js";
import { createMessageRepository } from "./messageRepository.js";
import { NOTES_SEARCH, createNotesRepository } from "./notesRepository.js";
import { createNewBotRepository } from "./newBotRepository.js";
import { createPolicyRepository } from "./policyRepository.js";
import { createBlockRepository } from "./blockRepository.js";
import { PUSH_QUEUE_SEARCH, createPushQueueRepository } from "./pushQueueRepository.js";
import { ROOMS_MEMORY_QUEUE_SEARCH, ROOMS_MEMORY_SEARCH, createRoomsMemoryRepository } from "./roomsMemoryRepository.js";
import {
  botVisibility,
  conversationVisibility,
  createChatRules,
  inReadableChat,
  ofReadableChatBot,
  ofReadableNote,
  ofReadableRoutine,
  chatReaderFor,
  homeReaderFor,
  readerFor,
  readerOf
} from "./rowPolicies.js";
import { BLOCK_SEARCH, BOT_SEARCH, CHAT_BOT_SEARCH, CHAT_PERSON_SEARCH, CHAT_SEARCH, MESSAGE_SEARCH } from "./searchSchemas.js";
import {
  TABLE_RESOURCES,
  botGithubRepoResource,
  botKnowledgePartResource,
  botKnowledgeResource,
  botRequestResource,
  botResource,
  botRoutineResource,
  chatBotResource,
  chatInviteResource,
  chatPersonResource,
  commonKnowledgeResource,
  botNoteResource,
  connectFollowUpResource,
  conversationResource,
  messageResource,
  personBlockResource,
  pushQueueResource,
  roomsMemoryQueueResource,
  roomsMemoryResource
} from "./tableResources.js";
import { createThoughtRepository } from "./thoughtRepository.js";
import { TURN_MESSAGE_SEARCH, createTurnRepository } from "./turnRepository.js";
import { REQUEST_SEARCH, ROUTINE_SEARCH, createWorkRepository } from "./workRepository.js";

// The bots' tables and who may read them (D-112). Apps, computer, files, account and integrations read bots, chats
// and bots in chats, and BotsFeature requires them, so the tables have a feature of their own that requires none of
// them: BotsFeature's services call its repositories, the others its read-only directory and its chat rules.
const ROW_POLICIES = new Map([
  [botResource, botVisibility],
  [conversationResource, conversationVisibility],
  [chatPersonResource, inReadableChat],
  [chatBotResource, inReadableChat],
  [messageResource, inReadableChat],
  [botRequestResource, inReadableChat],
  [botRoutineResource, ofReadableRoutine],
  [connectFollowUpResource, ofReadableChatBot],
  // A bot's rooms memory is made from public chats only, and the home's common knowledge is for everyone in the home
  // (D-113): the home's, as its bots are.
  [roomsMemoryResource, botVisibility],
  [commonKnowledgeResource, botVisibility],
  // A bot's notes are the chat they were learned in's (D-305).
  [botNoteResource, ofReadableNote]
]);
// The filters the repositories read by beyond each table's search fields (searchSchemas.js), with the queued work's
// (workRepository.js: what is due, by the database's clock), a turn's (turnRepository.js), the connect follow-ups'
// (followUpRepository.js), what the bots know (knowledgeRepository.js), remember (roomsMemoryRepository.js) and all
// know (commonKnowledgeRepository.js).
const SEARCH = new Map([
  [pushQueueResource, PUSH_QUEUE_SEARCH],
  [personBlockResource, BLOCK_SEARCH],
  [chatInviteResource, CHAT_INVITE_SEARCH],
  [botResource, BOT_SEARCH],
  [conversationResource, CHAT_SEARCH],
  [chatPersonResource, CHAT_PERSON_SEARCH],
  [chatBotResource, CHAT_BOT_SEARCH],
  [messageResource, { ...MESSAGE_SEARCH, ...TURN_MESSAGE_SEARCH }],
  [botKnowledgeResource, KNOWLEDGE_SEARCH],
  [botKnowledgePartResource, KNOWLEDGE_PART_SEARCH],
  [botRequestResource, REQUEST_SEARCH],
  [botRoutineResource, ROUTINE_SEARCH],
  [connectFollowUpResource, FOLLOW_UP_SEARCH],
  [roomsMemoryResource, ROOMS_MEMORY_SEARCH],
  [roomsMemoryQueueResource, ROOMS_MEMORY_QUEUE_SEARCH],
  [commonKnowledgeResource, COMMON_KNOWLEDGE_SEARCH],
  [botNoteResource, NOTES_SEARCH],
  [botGithubRepoResource, GITHUB_REPO_SEARCH]
]);

/** A table's owns entry: with its row policy and filters, when it has them. */
function ownsEntry(resource) {
  const extras = {
    ...(ROW_POLICIES.has(resource) ? { rowPolicy: ROW_POLICIES.get(resource) } : {}),
    ...(SEARCH.has(resource) ? { searchSchema: SEARCH.get(resource) } : {})
  };
  return Object.keys(extras).length ? { resource, ...extras } : resource;
}

const BotRecordsFeature = defineFeature({
  id: "mercbot.bots.records",
  domain: "bots",
  owns: [
    ...TABLE_RESOURCES.map(ownsEntry),
    ...AGENT_TABLE_RESOURCES
  ],
  // agent-runtime's stores keep their rows in their owner's system context (its reasons are its own); the
  // repositories write other people's places in a chat (unread, a new member) once a service has checked the caller.
  systemScope: "keep the bots' agent runs, goals, summaries and commands for every bot in every chat, and people's places in chats when a message, a member or a departure changes them",
  // People's names (a chat's people), who is in the home (its everyone chat, a new member), and the home itself,
  // locked while its first bot is made.
  requires: {
    profiles: "users.profiles",
    memberships: "workspaces.memberships",
    workspaces: "workspaces"
  },
  provides: {
    records: "mercbot.bots.records"
  },
  /**
   * @param {object} capabilities
   * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} capabilities.resources
   * @param {(reason: string) => object} capabilities.systemContext
   * @param {import("@jskit-ai/users-core/server/types").UserProfilesRepository} capabilities.profiles
   * @param {import("@jskit-ai/workspaces-core/server/types").WorkspaceMembershipsRepository} capabilities.memberships
   * @param {import("@jskit-ai/workspaces-core/server/types").WorkspacesRepository} capabilities.workspaces
   */
  setup({ resources, systemContext, profiles, memberships, workspaces }) {
    const work = createWorkRepository(resources);
    const homeTemplates = createHomeTemplateRepository({ resources });
    const blocks = createBlockRepository({ resources });
    const pushQueue = createPushQueueRepository({ resources, systemContext, blocks });
    const botRows = createBotRepository({ resources, workspaces, homeTemplates });
    /**
     * The home's main bot, made when it has none (D-169), for the apps, whose Builder it is until another is chosen: the
     * same making as the welcome chat's (bots.ensureMain), in a transaction of its own, as the home's system (a bot's
     * turn reads as its chat's reader, which makes no bots), made by the call's person. `{ id, name, color, made }`.
     * Never in a transaction that holds the home's row: it takes the home's lock.
     */
    async function ensureMainBot(options) {
      const home = { context: systemContext("make the home's main bot, its Builder until another is chosen").forWorkspace(String(resolveWorkspaceScopeValue(options.context))) };
      const person = resolveAuditActorId(options.context);
      const madeBy = person ? String(person) : null;
      const make = () => resources.bots.withTransaction(home, (txOptions) => botRows.ensureMain(txOptions, { madeBy }));
      const { main, made } = await retryLostInsertRace(home, make);
      return { id: String(main.id), name: main.name, color: main.color, made };
    }
    // Chats, their people and bots, each person's place in them, sections, and the home's joins and leaves.
    const chats = createChatRepository({ resources, systemContext, profiles, memberships });
    const { homeOf } = createCallerReaders();
    /** Everyone who can open a chat the caller reads (chatRepository.js chatReaders), or null. */
    const readersOf = async (chatId, options) =>
      chatReaders(await chats.find(String(chatId), options), { memberships, chatPeople: resources.chatPeople, homeOf }, options);
    const records = Object.freeze({
      // Bots, chats and bots in chats, for the other features: read-only, but for the main bot every home has (D-169),
      // and who can open a chat (D-112), to whom a bot's or a watch's words there show what it read.
      directory: Object.freeze({
        ...createBotDirectory(resources),
        ensureMainBot,
        chatReaders: readersOf,
        // Whether the call's home has more than one person, at most two memberships read (Add bots' suggestions, D-109).
        sharedHome: (options) => severalIn(memberships, homeOf(options), options)
      }),
      // The home's bots.
      bots: botRows,
      // With which of some people are in the call's home, their own memberships read alone (choosing who sees a table).
      chats: Object.freeze({ ...chats, membersAmong: (userIds, options) => membersAmong(memberships, homeOf(options), userIds, options) }),
      // The people each person blocked in the home (D-227).
      blocks,
      // The room an invitation into the home brings its person into (J10), and who joined by one.
      chatInvites: createChatInviteRepository({ resources, memberships }),
      // Everything said in a chat, and the notifications it queues for the chat's people (D-133).
      messages: createMessageRepository({ resources, systemContext, pushQueue }),
      pushQueue,
      // Bots archived (D-108), and the chats archiving one reaches.
      archives: createArchiveRepository({ resources, systemContext }),
      // The bots a person made and the chats they're in, with their homes, in every home a system context reaches.
      makers: createMakerRepository(resources),
      // Requests between bots, routines and their cards.
      work,
      // The connect cards a person started signing in from, until their bot has carried on (D-77).
      followUps: createFollowUpRepository(resources),
      // A person's approval rules and auto-review in each home.
      policies: createPolicyRepository(resources),
      // What a turn reads and keeps beside its chat: its messages, the to-do card and job notes.
      turns: createTurnRepository({ resources, work }),
      // New bots made together, New bot's one and a team's several, in the same statements (D-105).
      newBots: createNewBotRepository({ resources, homeTemplates }),
      // The home's own bot templates and what changed in them (D-98).
      homeTemplates,
      // What each bot knows, and the parts of it its turns search (D-107).
      knowledge: createKnowledgeRepository(resources),
      // Each bot's rooms memory of the home's public chats and its refreshes waiting, and the memory's reads (D-113).
      roomsMemory: createRoomsMemoryRepository(resources),
      // The home's common knowledge, which every bot reads, from the cards people said yes to (D-113).
      commonKnowledge: createCommonKnowledgeRepository(resources),
      // Each bot's notes, what it learns while it works, the chat it learned each in's (D-305).
      notes: createNotesRepository(resources),
      // The GitHub repositories each person let each bot use in its commands (D-128), the person's own.
      githubRepos: createGithubRepoRepository(resources),
      // What a bot thought at each step of a reply, kept outside production only (D-178).
      thoughts: createThoughtRepository({ resources, systemContext }),
      // The model's reader (R1, D-112): the one context a turn's model-facing reads pass, which reads what its chat may.
      readers: Object.freeze({
        forBot: (reader) => readerFor(systemContext, reader),
        forChat: (chat) => chatReaderFor(systemContext, chat),
        forHome: (memory) => homeReaderFor(systemContext, memory),
        of: readerOf
      }),
      // The chat rules other features' row policies apply to their rows of a bot in a chat and a person's own rows.
      rules: createChatRules(resources),
      agent: Object.freeze({
        // A busy run is answered busy without a refused insert (agentTables.js lookingRuns).
        createRuns: (dependencies = {}) => lookingRuns(
          createRuns({ ...dependencies, resources, systemContext }),
          resources.agentRuns,
          { context: systemContext("a bot's reply slot in a chat is looked at before it's claimed, in any home") }
        ),
        createSummaries: (dependencies) => createSummaries({ ...dependencies, resources, systemContext }),
        createGoals: (dependencies) => createGoals({ ...dependencies, resources, systemContext })
      })
    });
    return { records };
  }
});

export { BotRecordsFeature };
