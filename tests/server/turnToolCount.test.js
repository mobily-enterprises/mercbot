import assert from "node:assert/strict";
import test from "node:test";
import { toolPrints } from "../../packages/bots/src/server/botAgent.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { botNotesToolsFor } from "../../packages/bots/src/server/botNotes.js";
import { commonKnowledgeToolsFor } from "../../packages/bots/src/server/commonKnowledge.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { roomsMemoryToolsFor } from "../../packages/bots/src/server/roomsMemoryTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// The model takes at most 128 tools a call (D-42). Each kind of turn is counted at its most: every app a home can connect
// connected (Sedna's tools are the only ones a connection adds), an app hosting its own connection point (D-34), the
// chat's computer and the command line on, knowledge
// searched with its tools (D-107), the rooms memory and the home's common knowledge (D-113), the bot's notes (D-305), and
// goals and a request's own tools where the turn has them, as botReplies.js gives them (botTurns.js turnTools).
// Each kind of turn has one fixed set of tools, the same from turn to turn (D-42, 19 Dec 2026): a provider's prompt cache
// matches a request from its start, so a set that changed from turn to turn would make each request new to it.

const LIMIT = 128;
const EVERY_APP = Object.freeze({ skip: {}, removed: [], connected: ["sedna"] });
const CONNECTOR_APP = Object.freeze({ id: "tasks", name: "Tasks" });
const KNOWLEDGE = Object.freeze({ searchKnowledge: { id: "search_knowledge" }, readKnowledge: { id: "read_knowledge" } });
const GOALS = { create: async () => ({}), get: async () => ({}), update: async () => ({}) };
const PERSON = { remembers: true, tells: true, notes: true, goalOperations: GOALS, inbox: async () => [] };
const ASKS = { ask: async () => ({}), handOff: async () => ({}), answer: async () => "", askBack: async () => "", answerBot: async () => "" };
const ROUTINE = { routineRun: true, routine: { id: "1", runId: "2" }, notes: true };
const REQUEST = { viaBot: true, requestTools: ASKS, remembers: true };
const APP_TASK = { appsVia: { kind: "task" }, remembers: true };

// What each kind's turn passes buildTools, for any bot.
const KINDS = {
  "a person's turn in their own chat with it, which it leads": { chat: { kind: "private" }, leadsChat: true, ...PERSON },
  "a round of a person's goal in their own chat with it": { chat: { kind: "private" }, leadsChat: true, ...PERSON },
  "a person's turn in a room it leads": { chat: { kind: "public" }, leadsChat: true, ...PERSON },
  "a person's turn in a room another bot leads": { chat: { kind: "public" }, leadsChat: false, ...PERSON },
  "a routine's run": { chat: { kind: "private" }, leadsChat: true, ...ROUTINE },
  "another bot's request, in a chat it leads (D-46)": { chat: { kind: "public" }, leadsChat: true, ...REQUEST },
  "another bot's request, in a chat another bot leads": { chat: { kind: "public" }, leadsChat: false, ...REQUEST },
  "another bot's request, from outside the chat (O22)": { chat: { kind: "public" }, leadsChat: false, seated: false, ...REQUEST },
  "an app's task or watch": { chat: { kind: "private", bot_app_id: "5" }, leadsChat: true, ...APP_TASK }
};
// Another bot's own: a person's chat with it inside an app (D-147).
const OTHER_BOTS = { ...KINDS, "a person's turn in their chat with it inside an app (D-147)": { chat: { kind: "private", bot_app_id: "5" }, appSlug: "crm", leadsChat: true, ...PERSON } };
// The Builder's own: the welcome in its own chat, and an app's chat with it (an app's page, chats.app_id).
const BUILDERS = {
  ...KINDS,
  "the welcome in its own chat": { chat: { kind: "private", onboarding_step: "ask-name" }, leadsChat: true, ...PERSON },
  "a person's turn in an app's chat with it, which it leads": { chat: { kind: "private", app_id: "5" }, leadsChat: true, ...PERSON }
};
// The Builder's own chat, a person's turn or a goal round there (D-59's "build", botTurns.js buildsApps).
const BUILDS = ["a person's turn in their own chat with it, which it leads", "a round of a person's goal in their own chat with it"];

/** What one kind of turn offers, of the home's Builder when `isBuilder`, else of another bot: each tool as buildTools makes it. */
function turnOf({ chat, remembers = false, tells = false, notes = false, seated = true, ...turn }, isBuilder, { home = "11", person = "12", knowledgeTools = KNOWLEDGE } = {}) {
  const seat = { id: "13", workspace_id: home, user_id: person, name: "Bot", chat_id: "14", chat_bot_id: seated ? "15" : null, chat: { id: "14", ...chat } };
  const { tools } = buildTools(turnDoubles({
    ...turn,
    seat,
    isBuilder,
    toolSwitches: EVERY_APP,
    integrations: { connectors: { apps: () => [CONNECTOR_APP] } },
    knowledgeTools,
    roomsMemoryTools: roomsMemoryToolsFor({ records: {}, roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, seat, turn: { remembers, tells, timeZone: "UTC" }, call: {} }),
    commonKnowledgeTools: commonKnowledgeToolsFor({ turn: { tells, home: "Home" }, withoutSecrets: async (text) => text }),
    botNotesTools: botNotesToolsFor({ records: {}, seat, turn: { notes, person }, call: {}, home: () => ({}), withoutSecrets: async (text) => text })
  }));
  return tools;
}

/** The ids of the tools one kind of turn offers. */
const toolsIn = (turn, isBuilder) => Object.values(turnOf(turn, isBuilder)).map((tool) => tool.id);

/**
 * What the Builder of its own offers in a turn of `kind` (botTurns.js turnTools): in its own chat, making apps
 * (buildsApps), its role's tools alone; in every other turn, its role's tools and the chat's computer when it leads
 * (buildersRole).
 */
const builderTurn = (kind) => ({ ...BUILDERS[kind], ...(BUILDS.includes(kind) ? { buildsApps: true } : { buildersRole: true }) });

/** Each kind's count, by kind. */
const countsOf = (kinds, isBuilder, turnFor = (kind) => kinds[kind]) =>
  Object.fromEntries(Object.keys(kinds).map((kind) => [kind, toolsIn(turnFor(kind), isBuilder).length]));

// The home's accounts, the Vault and connected apps, which only the home's main bot uses when the Builder is a bot of its
// own (the Builder's role, D-42): it keeps suggest_connect, which calendars_link offers when no calendar is connected.
const ACCOUNTS = [
  "show_draft", "send_draft", "discard_draft", "vault_list", "vault_card",
  "calendar_events", "calendar_info", "add_calendar_event", "change_calendar_event", "delete_calendar_event", "answer_invitation",
  "search_email", "read_email", "mail_account", "mail_drafts", "organise_email", "mail_labels", "forward_email",
  "contacts_info", "contact_change", "find_contact",
  "list_drive_files", "create_drive_document", "bin_drive_file", "save_to_drive", "drive_find", "drive_read", "drive_change", "drive_comments",
  "github_search", "github_activity", "github_read", "github_comment", "github_code", "github_pulls", "github_issues", "github_find",
  "github_discussions", "github_change",
  "connected_app_actions", "use_connected_app"
];
// The chat's computer (the web, sign-in codes) and coding: its leader's (D-197).
const COMPUTER = [
  "open_web_page", "browser_tabs", "use_web_page", "sign_in_with_saved_login", "ask_for_login", "open_on_screen", "ask_for_help",
  "start_sign_in", "fill_sign_in_code", "connect_coding_account", "start_coding", "check_coding"
];
const SEDNA = ["sedna_messages", "sedna_lists", "sedna_attachments", "sedna_draft", "sedna_mail", "sedna_sort", "sedna_assign", "sedna_contacts"];

test("every kind of turn of a bot other than the Builder offers at most 128 tools at its most, 123 in an app's chat", () => {
  const counts = countsOf(OTHER_BOTS, false);
  assert.deepEqual(Object.entries(counts).filter(([, count]) => count > LIMIT), []);
  assert.equal(Math.max(...Object.values(counts)), 123);
});

test("every kind of turn of a Builder that isn't the home's main bot offers at most 128 tools at its most", () => {
  const counts = countsOf(BUILDERS, true, builderTurn);
  assert.deepEqual(Object.entries(counts).filter(([, count]) => count > LIMIT), []);
});

test("a Builder that isn't the home's main bot offers, at its most, these many tools in each kind of turn", () => {
  assert.deepEqual(countsOf(BUILDERS, true, builderTurn), {
    "a person's turn in their own chat with it, which it leads": 86,
    "a round of a person's goal in their own chat with it": 86,
    "a person's turn in a room it leads": 98,
    "a person's turn in a room another bot leads": 84,
    "a routine's run": 82,
    "another bot's request, in a chat it leads (D-46)": 97,
    "another bot's request, in a chat another bot leads": 83,
    "another bot's request, from outside the chat (O22)": 74,
    "an app's task or watch": 83,
    "the welcome in its own chat": 98,
    "a person's turn in an app's chat with it, which it leads": 98
  });
});

test("the Builder making apps in its own chat has its role's tools alone: none of the home's accounts, the Vault, the computer or coding", () => {
  const leading = toolsIn(BUILDERS["a person's turn in their own chat with it, which it leads"], true);
  const building = toolsIn(builderTurn("a person's turn in their own chat with it, which it leads"), true);
  assert.deepEqual(leading.filter((id) => !building.includes(id)), [...ACCOUNTS, ...COMPUTER, ...SEDNA].sort(byOrderIn(leading)));
  assert.deepEqual(building.filter((id) => !leading.includes(id)), []);
});

test("a Builder that isn't the home's main bot has none of the home's accounts, the Vault or connected apps in any of its turns", () => {
  const offered = Object.keys(BUILDERS).map((kind) => [kind, toolsIn(builderTurn(kind), true).filter((id) => [...ACCOUNTS, ...SEDNA].includes(id))]);
  assert.deepEqual(offered.filter(([, ids]) => ids.length), []);
});

test("the Builder's other turns in a chat it leads add the chat's computer and coding to the tools it makes apps with, and nothing else", () => {
  const building = toolsIn(builderTurn("a person's turn in their own chat with it, which it leads"), true);
  const leading = toolsIn(builderTurn("a person's turn in a room it leads"), true);
  assert.deepEqual([leading.filter((id) => !building.includes(id)), building.filter((id) => !leading.includes(id))], [COMPUTER, []]);
});

/** Sorts ids by where they are in `ids`. */
function byOrderIn(ids) {
  return (left, right) => ids.indexOf(left) - ids.indexOf(right);
}

test("the Builder's turns of every kind offer the tools they share in one order", () => {
  const lists = Object.keys(BUILDERS).map((kind) => [kind, toolsIn(builderTurn(kind), true)]);
  const unordered = [];
  for (const [kind, ids] of lists) {
    for (const [other, otherIds] of lists) {
      const shared = ids.filter((id) => otherIds.includes(id));
      if (shared.join() !== otherIds.filter((id) => ids.includes(id)).join()) unordered.push(`${kind} / ${other}`);
    }
  }
  assert.deepEqual(unordered, []);
});

// What every bot's turns vary by, the Builder's other turns' too: leading the chat (D-197: routines, the computer, sign-in
// codes and coding), being seated in it (O22: the command line, planning, goals), and what a kind of turn can't use at all
// (a person's own turn's memory, change_additions, start_room and goals; a routine's nothing_new; a request's answers).
const LEADS = ["create_routine", "update_routine", "open_web_page", "browser_tabs", "use_web_page", "sign_in_with_saved_login", "ask_for_login", "open_on_screen", "ask_for_help"];
const SIGN_INS = ["start_sign_in", "fill_sign_in_code", "connect_coding_account", "start_coding", "check_coding"];
const TELLS = ["read_further_back", "share_common_knowledge", "remember", "forget"];
const GOALS_TOOLS = ["invite_bot", "create_goal", "get_goal", "update_goal"];
const ANSWERS = ["answer_request", "ask_back", "answer_bot"];

test("the Builder's other turns differ only by leading the chat and by the tools a kind of turn can't use", () => {
  const most = toolsIn(builderTurn("a person's turn in a room it leads"), true);
  const differences = Object.fromEntries(Object.keys(BUILDERS).filter((kind) => !BUILDS.includes(kind)).map((kind) => {
    const ids = toolsIn(builderTurn(kind), true);
    return [kind, { without: most.filter((id) => !ids.includes(id)), with: ids.filter((id) => !most.includes(id)) }];
  }));
  assert.deepEqual(differences, {
    "a person's turn in a room it leads": { without: [], with: [] },
    "a person's turn in a room another bot leads": { without: [...LEADS, ...SIGN_INS], with: [] },
    "a routine's run": {
      without: ["recall", "read_chat", "read_further_back", "share_common_knowledge", "keep_notes", "update_todos", "change_additions", "start_room", ...GOALS_TOOLS, ...SIGN_INS],
      with: ["nothing_new"]
    },
    "another bot's request, in a chat it leads (D-46)": { without: TELLS, with: ANSWERS },
    "another bot's request, in a chat another bot leads": { without: [...LEADS, ...TELLS, ...SIGN_INS], with: ANSWERS },
    "another bot's request, from outside the chat (O22)": {
      without: [...LEADS, "run_command", "check_command", "read_command_output", ...TELLS, "keep_notes", "update_todos", ...GOALS_TOOLS, ...SIGN_INS],
      with: ANSWERS
    },
    "an app's task or watch": { without: [...TELLS, "change_additions", "start_room", ...GOALS_TOOLS, ...SIGN_INS], with: [] },
    "the welcome in its own chat": { without: [], with: [] },
    "a person's turn in an app's chat with it, which it leads": { without: [], with: [] }
  });
});

// Each tool as the model is shown it (botAgent.js toolPrints), searched knowledge left out: its stand-ins above are only ids.
test("each kind of turn's tools are the same, word for word, from one turn to the next and from home to home", () => {
  const changed = [];
  const printsOf = (turn, isBuilder, whose = {}) => toolPrints(turnOf(turn, isBuilder, { ...whose, knowledgeTools: {} }));
  for (const [kinds, isBuilder, turnFor] of [[OTHER_BOTS, false, (kind) => OTHER_BOTS[kind]], [BUILDERS, true, builderTurn]]) {
    for (const kind of Object.keys(kinds)) {
      const prints = [printsOf(turnFor(kind), isBuilder), printsOf(turnFor(kind), isBuilder), printsOf(turnFor(kind), isBuilder, { home: "21", person: "22" })];
      if (prints[1].join() !== prints[0].join() || prints[2].join() !== prints[0].join()) changed.push(`${isBuilder ? "Builder" : "other bot"}: ${kind}`);
    }
  }
  assert.deepEqual(changed, []);
});

// PENDING the owner's decision on a home whose Builder is its main bot (19 Dec 2026): that bot keeps every tool in every
// turn, as the person's own chat with their main bot is used for everything, and some of its turns offer more than 128.
// This holds today's counts so that a change to them is noticed; it is not the 128 rule, which waits on that decision.
test("PENDING: a Builder that is the home's main bot keeps every tool in every turn, today's counts", () => {
  assert.deepEqual(countsOf(BUILDERS, true), {
    "a person's turn in their own chat with it, which it leads": 147,
    "a round of a person's goal in their own chat with it": 147,
    "a person's turn in a room it leads": 147,
    "a person's turn in a room another bot leads": 133,
    "a routine's run": 132,
    "another bot's request, in a chat it leads (D-46)": 146,
    "another bot's request, in a chat another bot leads": 132,
    "another bot's request, from outside the chat (O22)": 123,
    "an app's task or watch": 132,
    "the welcome in its own chat": 147,
    "a person's turn in an app's chat with it, which it leads": 147
  });
});
