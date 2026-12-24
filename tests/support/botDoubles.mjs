// Collaborators for tests that build the bots service, its turns in chats (chatTurns.js) or one reply's tools without
// the features around them. Each neutral double stands for a home with nothing set up: no computer, nothing connected,
// no files, no apps, no other bot to ask. A test passes the parts it exercises (a real file store, a computer that
// answers) and the rest are filled in, member by member.
import { estimateAtProvider } from "../../packages/account/src/server/cost.js";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { blankerOf, fingerprintOf, fingerprintsUnder } from "../../packages/account/src/server/vaultFingerprints.js";
import { createBackgroundWork } from "../../packages/bots/src/server/backgroundWork.js";
import { createBotNotes } from "../../packages/bots/src/server/botNotes.js";
import { createCommonKnowledge } from "../../packages/bots/src/server/commonKnowledge.js";
import { createRoomsMemory } from "../../packages/bots/src/server/roomsMemory.js";
import { createBotsService } from "../../packages/bots/src/server/botsService.js";
import { createChatMembers } from "../../packages/bots/src/server/chatMembers.js";
import { createChatTurns } from "../../packages/bots/src/server/chatTurns.js";
import { NO_TEMPLATE_LINKS } from "../../packages/bots/src/server/botTemplates.js";
import { createChatModel } from "../../packages/bots/src/server/model.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { isPagePath } from "../../packages/files/src/server/pageDocument.js";
import { memberOptions, startBotParts } from "./botRecords.mjs";
import { cleanupStack } from "./cleanupStack.mjs";
import { FREE_RECORDER } from "./freeRecorder.mjs";
import { connectTestDatabase } from "./testDatabase.mjs";
import { testFeatureEnv, testServerEnv } from "./testEnv.mjs";
import { fileReads } from "./fileReads.mjs";

/**
 * The chat model as BotsFeature makes it, from a test server's environment (testServerEnv): no kind of AI is set up, so
 * a call that reaches it, rather than the test's stand-in reply, fails here instead of reaching a provider.
 */
const testModel = () => createChatModel(testServerEnv());

export { FREE_RECORDER };
// A home of people of the test's own and its bots, which most bots tests stand on (tests/support/homes.mjs).
export { botsOf, homeOfPeople } from "./homes.mjs";

const missing = (what) => async () => {
  throw new Error(`There's no ${what} in this test.`);
};

const neutral = {
  // What work uses is recorded nowhere and the home is never paused.
  meter: () => ({
    ...createMeter({ recorder: FREE_RECORDER }),
    pausedMessage: async () => null,
    // What some tokens cost, as Mercbot's own recorder answers: the provider's report, else unknown (D-107, D-272).
    estimateNano: estimateAtProvider,
    // A recurring task's runs and costs (D-132) are counted nowhere.
    countTaskRun: async () => true,
    taskCosts: async () => []
  }),
  notices: () => ({ publish: async () => {}, publishEach: async () => {}, publishMany: async () => {}, subscribe: () => () => {}, onMissed: () => () => {} }),
  // The chats' computers, keyed by their chat's id (D-197).
  computer: () => ({
    hold: async () => {},
    // No computer is awake, so none is put to sleep, none is left behind by a deleted chat, and no sign-in is noted.
    sleepHome: async () => {},
    chatRemoved: async () => {},
    chatsRemoved: async () => {},
    noteSignIn: async () => {},
    status: async () => null,
    screenshot: async () => null,
    act: missing("computer"),
    browse: missing("computer"),
    fill: missing("computer"),
    code: missing("computer"),
    takeOver: missing("computer"),
    handBack: missing("computer"),
    startRecording: missing("computer"),
    stopRecording: missing("computer")
  }),
  integrations: () => ({
    skills: async () => [],
    skillNames: async () => [],
    skillNamed: async () => null,
    reachableAccounts: async () => [],
    namesOf: async () => new Map(),
    hasConnected: async () => false,
    accountLabels: async () => [],
    toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: [] }),
    app: () => null,
    appName: (id) => id,
    appNamed: () => null,
    // No sign-in finishes here, so no connect follow-up is ever marked by one.
    // No GitHub App here (D-128): commands never sign in to GitHub.
    connections: { accessToken: missing("connected account"), whenConnected: () => () => {}, github: { ready: () => false } },
    // No app that hosts its own connection point (D-34) is in the catalogue.
    connectors: { apps: () => [], actions: missing("connected account"), use: missing("connected account") },
    createSkill: missing("skill store"),
    updateSkill: missing("skill store"),
    deleteSkill: missing("skill store")
  }),
  files: () => ({
    store: {
      // A place no neutral member reads (there are no files here), not a copy of the store's own.
      placeFor: () => ({}),
      list: async () => ({}),
      ...fileReads(missing("file")),
      resolve: missing("file store"),
      write: missing("file store"),
      widened: missing("file store"),
      // Work another bot asked for (D-112 amended 2026-12-12): no files here to only read.
      asked: (place) => place,
      // Its Database files read as the turn reads (D-130 amended 2026-12-23): no files here to read.
      readsAs: (place) => place,
      settle: async () => {},
      move: missing("file store")
    },
    commandOutput: missing("command line"),
    apps: {
      session: () => ({ help: async () => "", call: missing("office app"), close: async () => {} }),
      textOf: missing("office app"),
      voiceMemo: missing("office app"),
      chartImage: missing("office app")
    },
    shell: {
      available: () => false,
      start: missing("command line"),
      check: missing("command line"),
      wholeOutputOf: missing("command line"),
      startSweeping: () => {},
      // A bot's /work, emptied as its reply ends (D-184): there's none here, so it's empty already.
      clearWork: async () => true,
      onEnd: () => () => {}
    },
    // Pages (D-74): which paths are pages, as the files feature says; no page is saved or changed here.
    pages: {
      isPagePath,
      save: missing("pages"),
      edited: async () => null,
      pathChanged: async () => {},
      standalone: missing("pages")
    },
    // No copy's check of pictures and videos (D-90): everything is allowed, and nothing is queued.
    media: createMediaChecks({ guard: createMediaGuard(null), mediaChecks: null, systemContext: null, store: null })
  }),
  apps: () => ({
    // No apps in the home: none found by id (a Builder room) or by a search.
    apps: { builder: async () => null, findApp: async () => null, findApps: async () => [], searchViews: async () => [], queueTask: missing("apps") },
    // A template's tables (D-130) aren't made: a test that needs them passes the real catalog.
    catalog: { ensureTable: async () => ({ table: null, made: [] }), ensureOwnTable: async () => ({ table: null, made: [] }) },
    registry: {},
    gate: {},
    // No watches, so none pauses (an archived bot's, or those of a person who left the home), and a watch's task runs.
    watches: { pauseIn: async () => [], whyNotRun: async () => null },
    scripts: {},
    // No calendar or address book linked to the home (D-255).
    layers: { stateLine: async () => "", calendarChoices: missing("layers"), linkCalendar: missing("layers") }
  })
};

// What one reply's tools keep and read through their owners, with nothing kept: no routines, messages, chats or saved
// logins, a to-do card nobody wrote, nobody's name, and no other bot in the home. The model's reader is a plain
// context here: a test that reads the database passes its own records.
const turnNeutral = {
  records: () => ({
    work: {
      routinesOf: async () => [],
      routineNamed: async () => null,
      createRoutine: missing("routine store"),
      changeRoutine: missing("routine store"),
      changeRoutineOf: missing("routine store"),
      deleteRoutine: missing("routine store"),
      patchCards: missing("card store")
    },
    turns: {
      messages: async () => [],
      latestMessage: async () => null,
      planning: () => ({ currentTodos: async () => undefined, mergeTodos: missing("to-do card"), jobNotes: async () => null, setJobNotes: missing("job notes") })
    },
    chats: { readableFrom: async () => [], people: async () => [], bots: async () => [] },
    readers: { forBot: () => ({}), of: () => null },
    directory: { findBot: async () => null, listHomeBots: async () => [], homeBotJobs: async () => [], botNames: async () => new Map(), chatBotOf: async () => null }
  }),
  profiles: () => ({ findById: async () => null }),
  // Every home Neutral (D-276).
  tones: () => ({ homeTone: async () => "neutral" }),
  // Nobody has given a country: no country line in a turn's state note (countryInTurns.test.js's).
  countries: () => ({ countryOf: async () => null }),
  // A Vault with nothing saved in it (D-263): no logins or secrets, and nothing to list or show.
  account: () => ({
    openLogins: async () => [],
    vaultBlanker: async () => (text) => text,
    vault: async () => ({ items: [], next: null, counts: { all: 0, login: 0, card: 0, secret: 0, contact: 0 } }),
    vaultItem: async () => null,
    saveLogin: missing("Vault")
  }),
  // A call with no one in it: the neutral members read nothing with it, and a test that reads the database passes its own.
  call: () => ({ context: {} })
};

/** The keys a test's Vault fingerprints its values under (D-263), as a home's own key would. */
const TEST_PRINTS = fingerprintsUnder(Buffer.alloc(32, 3));

/**
 * The account's `vaultBlanker` over a Vault holding `values` (D-263): each found by fingerprint, as the account finds
 * them. `values` may be a function of the call's options answering them, or throwing as the account does when the Vault
 * can't be read.
 * @param {string[] | ((options: object) => Promise<string[]>)} values
 */
export const vaultHolding = (values) => async (options) => {
  const held = typeof values === "function" ? await values(options) : values;
  return blankerOf(held.map((value) => fingerprintOf(value, TEST_PRINTS)).filter(Boolean), TEST_PRINTS);
};

// The bots service's other owners, as BotsFeature is given them, with no one and nothing in them.
const serviceNeutral = {
  profiles: () => ({ findById: async () => null }),
  // The server's record of unexpected failures (D-312): a test that reads it passes its own.
  failures: () => ({ record: () => {} }),
  // Every home Neutral, its tone set nowhere (D-276): a test of tones passes startBotParts' real ones.
  tones: () => ({ homeTone: async () => "neutral", changeHomeTone: missing("home's tone") }),
  // Nobody has given a country (countryInTurns.test.js has the line).
  countries: () => ({ countryOf: async () => null }),
  workspaces: () => ({ findById: async () => null }),
  systemContext: () => () => {
    throw new Error("There's no background work in this test: pass startBotParts(knex, context).");
  }
};

// The service's own collaborators; the reply's turn callbacks and per-turn data come on top.
const SERVICE = ["meter", "notices", "computer", "integrations", "files", "apps"];
const TURN = {
  // Its rooms memory and the home's common knowledge (roomsMemoryTools.js, commonKnowledge.js): no recall, read_chat or
  // share_common_knowledge in a tools test.
  roomsMemoryTools: () => () => ({}),
  commonKnowledgeTools: () => () => ({}),
  handOff: () => async () => ({ error: "There's no other bot to ask in this test." }),
  // Each person's Making apps chat (makingApps.js): none in a tools test.
  makingApps: () => ({ handOff: missing("Making apps chat"), open: missing("Making apps chat") }),
  requestTools: () => ({ ask: async () => ({ error: "There's no other bot to ask in this test." }), answer: null, askBack: null, answerBot: null }),
  settleDraft: () => missing("draft"),
  post: () => async () => {},
  botSkills: () => [],
  goalOperations: () => null,
  inbox: () => null,
  notebook: () => null,
  appsVia: () => null,
  workingRequestId: () => null
};

// The parts of a collaborator a test's own members are put over member by member too, one level down.
const NESTED = { files: ["store", "apps", "shell", "pages"], apps: ["apps", "watches"], integrations: ["connections"] };

// One collaborator: the test's own members over the neutral ones.
function complete(name, given) {
  const base = neutral[name]();
  if (given === undefined || given === null) return base;
  const merged = { ...base, ...given };
  for (const part of NESTED[name] ?? []) if (given[part]) merged[part] = { ...base[part], ...given[part] };
  return merged;
}

/**
 * createBotsService's options with every collaborator the test leaves out (or passes as null) filled in.
 * @param {object} options
 */
export function serviceDoubles(options) {
  // A test server's env (testFeatureEnv: the live object, read as it is when read, with what the test sets with
  // setTestSettings, as a test copy, and nothing else of the test process's), and the chat model, as the feature passes them.
  const filled = { env: testFeatureEnv, model: testModel(), templateLinks: NO_TEMPLATE_LINKS, ...options };
  for (const name of SERVICE) filled[name] = complete(name, options[name]);
  // Without startBotParts (tests/support/botRecords.mjs): nobody's name, no home's name, and no background work.
  for (const [name, make] of Object.entries(serviceNeutral)) if (options[name] === undefined || options[name] === null) filled[name] = make();
  return filled;
}

/**
 * The bots service made from serviceDoubles(options), its background work drained when the test ends and before its
 * database closes, as a stopping server's bots drain it (botLoops.js drain, D-19). A reply leaves work behind it, such as its compaction
 * check: left running, its next query asks the closing Knex pool for a connection, which waits out the pool's 60 s
 * acquire timeout and keeps the file's process alive.
 * @param {{ after: (work: () => unknown) => void }} cleanup the test's cleanups, newest first (cleanupStack), with the
 *   database connection added before this
 * @param {object} options as serviceDoubles takes them
 */
export function startBotsService(cleanup, options) {
  const bots = createBotsService(serviceDoubles(options));
  cleanup.after(() => bots.drain(10000));
  return bots;
}

/**
 * buildTools's options likewise, with the turn callbacks and per-turn data (null when absent) too, and the records,
 * profiles, account and call options the tools read and write through (a test that reads the database passes its own).
 * @param {object} options
 */
export function turnDoubles(options) {
  // The bot leads its chat, so it has the chat's computer (D-197), unless the test says it doesn't.
  const filled = { env: testFeatureEnv, model: testModel(), leadsChat: true, ...options };
  for (const name of ["computer", "integrations", "files", "apps"]) filled[name] = complete(name, options[name]);
  for (const [name, make] of Object.entries({ ...turnNeutral, ...TURN })) if (options[name] === undefined || options[name] === null) filled[name] = make();
  return filled;
}

// What the turns are given beside the service's collaborators, with nothing in them: every action allowed, knowledge
// that knows nothing, and no welcome chat's steps (a test's chats have none).
const turnsNeutral = {
  approvals: () => ({ decide: async () => "allow" }),
  // The server's record of unexpected failures (D-312): a test that reads it passes its own.
  failures: () => ({ record: () => {} }),
  knowledge: () => ({ forTurn: async () => null, stateLines: async () => [], toolsFor: () => ({}) }),
  // Nobody has given a country (countryInTurns.test.js has the line).
  countries: () => ({ countryOf: async () => null }),
  onboarding: () => ({ beforeMessage: async () => [], afterMessage: async () => ({}), choiceAnswered: async () => ({}) })
};

/**
 * Notices that keep what was published, each as `{ topic, keys, event }` (keys as strings) in `told`, and tell no
 * one: for a test that reads which pages were told of what.
 * @param {Array<{ topic: string, keys: string[], event: unknown }>} [told]
 */
export function recordingNotices(told = []) {
  return {
    told,
    publish: async (topic, key, event) => { told.push({ topic, keys: [String(key)], event }); },
    publishEach: async (topic, keys, event) => { told.push({ topic, keys: keys.map(String), event }); },
    publishMany: async (topic, news) => { for (const { keys, event } of news) told.push({ topic, keys: keys.map(String), event }); },
    subscribe: () => () => {},
    onMissed: () => () => {}
  };
}

/**
 * Notices as servers share them (packages/notices' LISTEN/NOTIFY), for two or more servers in one test: what any of
 * them publishes reaches every listener at once. `published` lists the [topic, key] of each publish().
 */
export function sharedNotices() {
  const listeners = new Map();
  const published = [];
  const tell = (topic, key, event) => {
    for (const listener of [...(listeners.get(`${topic}:${key}`) ?? [])]) listener(event);
  };
  return {
    published,
    publish: async (topic, key, event) => {
      published.push([topic, String(key)]);
      tell(topic, String(key), event);
    },
    publishEach: async (topic, keys, event) => keys.forEach((key) => tell(topic, String(key), event)),
    publishMany: async (topic, news) => news.forEach(({ keys, event }) => keys.forEach((key) => tell(topic, String(key), event))),
    subscribe: (topic, key, listener) => {
      const name = `${topic}:${key}`;
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(listener);
      return () => listeners.get(name)?.delete(listener);
    },
    onMissed: () => () => {}
  };
}

/**
 * The bots' turns in chats (chatTurns.js) on the test database, for the turn tests: the bots' records and what
 * BotsFeature gives beside them (startBotParts), the chat routes' chats (chatMembers.js), and the neutral doubles for
 * the rest. Also a test's own database connection and its cleanups (newest first): add the rows a test makes to
 * `cleanup` after this, so they go before the connection closes. Drain the background work before reading what the
 * bots said: a reply that outlives its request goes on in it.
 * The bots' rooms memory (roomsMemory.js, D-113) is the real one on the test's records: `writeMemory` stands in for a
 * digest's model call (none is made without it); `roomsMemory` (the turns' and
 * the chats') is answered for the test to refresh and forget with, and `commonKnowledge` (the home's, which the turns
 * read) for it to list and remove with.
 * @param {import("node:test").TestContext} context
 * @param {object} [options] createChatTurns's collaborators over the neutral ones; `reply` stands in for the model;
 *   `records`, given the bots' records, answers the records the turns use (a stand-in around one of them); `shared`,
 *   the connection and bots' parts its file started once (startChatTurnsOnce), which the test then uses rather than
 *   starting its own, and leaves to the file to stop
 */
export async function startChatTurns(context, { shared = null, ...options } = {}) {
  const cleanup = cleanupStack(context);
  const knex = shared?.knex ?? (await connectTestDatabase());
  if (!shared) cleanup.after(() => knex.destroy());
  const parts = shared?.parts ?? (await startBotParts(knex, cleanup));
  const filled = { env: testFeatureEnv, model: testModel(), ...parts, ...options };
  filled.records = options.records ? options.records(parts.records) : parts.records;
  // A recurring task's run is counted without the run waiting for it (backgroundRuns.js): each count under way is kept
  // here, for `taskRunsCounted` to wait on.
  const counting = new Set();
  const countTaskRun = filled.meter?.countTaskRun;
  if (typeof countTaskRun === "function") {
    filled.meter = {
      ...filled.meter,
      countTaskRun: (...args) => {
        const count = Promise.resolve(countTaskRun(...args));
        counting.add(count);
        count.then(() => counting.delete(count), () => counting.delete(count));
        return count;
      }
    };
  }
  for (const name of ["notices", "computer", "integrations", "files", "apps"]) filled[name] = complete(name, options[name]);
  for (const [name, make] of Object.entries(turnsNeutral)) filled[name] = options[name] ? { ...make(), ...options[name] } : make();
  const background = createBackgroundWork();
  cleanup.after(() => background.drain(10000));
  const { records, notices, computer, systemContext } = filled;
  const roomsMemory = createRoomsMemory({
    records,
    systemContext,
    workspaces: filled.workspaces,
    model: filled.model,
    meter: filled.meter,
    background,
    write: options.writeMemory ?? (async () => { throw new Error("There's no model in this test: pass writeMemory."); })
  });
  // Archiving a chat pauses its work with the turns' pauseWork, and deleting a public chat forgets it, as the bots
  // service wires them.
  const chats = createChatMembers({
    records,
    notices,
    computer,
    systemContext,
    pauseWork: (...args) => turns.pauseWork(...args),
    forget: (botIds, callOptions) => roomsMemory.forget({ botIds }, callOptions)
  });
  const commonKnowledge = createCommonKnowledge({ records });
  const botNotes = createBotNotes({ records });
  const turns = createChatTurns({ ...filled, roomsMemory, commonKnowledge, botNotes, chats, background });
  return {
    knex,
    cleanup,
    turns,
    chats,
    roomsMemory,
    commonKnowledge,
    records: filled.records,
    meter: filled.meter,
    systemContext: filled.systemContext,
    drain: (ms = 10000) => background.drain(ms),
    /** Waits for the counts of recurring tasks' runs under way (meter.countTaskRun), each settled. */
    taskRunsCounted: () => Promise.allSettled([...counting]),
    /** A member's request in a home, as the chat routes make it. */
    as: (userId, homeId) => memberOptions({ userId, homeId })
  };
}

/**
 * What startChatTurns starts that no test changes, started once for a test file: a connection to the test database and
 * the bots' records with what BotsFeature gives beside them (startBotParts). Each test passes it to startChatTurns (or
 * askingChat) as `shared`, which builds only the test's own turns, doubles and background work on it, so a test pays for
 * its own home alone ("a server starts once per file"). The file stops it after its tests: `after(() => shared.stop())`.
 */
export async function startChatTurnsOnce() {
  const knex = await connectTestDatabase();
  const stopping = [];
  try {
    const parts = await startBotParts(knex, { after: (work) => stopping.push(work) });
    return Object.freeze({
      knex,
      parts,
      async stop() {
        try {
          while (stopping.length) await stopping.pop()();
        } finally {
          await knex.destroy();
        }
      }
    });
  } catch (error) {
    await knex.destroy();
    throw error;
  }
}
