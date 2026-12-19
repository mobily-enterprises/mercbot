import assert from "node:assert/strict";
import test from "node:test";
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

const LIMIT = 128;
const EVERY_APP = Object.freeze({ skip: {}, removed: [], connected: ["sedna"] });
const CONNECTOR_APP = Object.freeze({ id: "tasks", name: "Tasks" });
const KNOWLEDGE = Object.freeze({ searchKnowledge: { id: "search_knowledge" }, readKnowledge: { id: "read_knowledge" } });
const GOALS = { create: async () => ({}), get: async () => ({}), update: async () => ({}) };
const PERSON = { remembers: true, tells: true, notes: true, goalOperations: GOALS, inbox: async () => [] };
const ASKS = { ask: async () => ({}), handOff: async () => ({}), answer: async () => "", askBack: async () => "", answerBot: async () => "" };

// What each kind's turn passes buildTools.
const KINDS = {
  "a person's turn in their own chat with it, which it leads": { chat: { kind: "private" }, leadsChat: true, ...PERSON },
  "a person's turn in a room it leads": { chat: { kind: "public" }, leadsChat: true, ...PERSON },
  "a person's turn in a room another bot leads": { chat: { kind: "public" }, leadsChat: false, ...PERSON },
  "a person's turn in their chat with it inside an app (D-147)": { chat: { kind: "private", bot_app_id: "5" }, appSlug: "crm", leadsChat: true, ...PERSON },
  "a routine's run": { chat: { kind: "private" }, leadsChat: true, routineRun: true, routine: { id: "1", runId: "2" }, notes: true },
  "another bot's request, in a chat it leads (D-46)": { chat: { kind: "public" }, leadsChat: true, viaBot: true, requestTools: ASKS, remembers: true },
  "an app's task or watch": { chat: { kind: "private", bot_app_id: "5" }, leadsChat: true, appsVia: { kind: "task" }, remembers: true }
};

/** How many tools one kind of turn offers, of the home's Builder when `isBuilder`, else of another bot. */
function toolsIn({ chat, remembers = false, tells = false, notes = false, ...turn }, isBuilder) {
  const seat = { id: "13", workspace_id: "11", user_id: "12", name: "Bot", chat_id: "14", chat_bot_id: "15", chat: { id: "14", ...chat } };
  const { tools } = buildTools(turnDoubles({
    ...turn,
    seat,
    isBuilder,
    toolSwitches: EVERY_APP,
    integrations: { connectors: { apps: () => [CONNECTOR_APP] } },
    knowledgeTools: KNOWLEDGE,
    roomsMemoryTools: roomsMemoryToolsFor({ records: {}, roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, seat, turn: { remembers, tells, timeZone: "UTC" }, call: {} }),
    commonKnowledgeTools: commonKnowledgeToolsFor({ turn: { tells, home: "Home" }, withoutSecrets: async (text) => text }),
    botNotesTools: botNotesToolsFor({ records: {}, seat, turn: { notes, person: "12" }, call: {}, home: () => ({}), withoutSecrets: async (text) => text })
  }));
  return Object.values(tools).map((tool) => tool.id);
}

// What the Builder making apps in its own chat leaves to other bots (D-59's build turn, buildTools' buildsApps): the
// home's accounts, the Vault, connected apps, the computer and coding. It keeps suggest_connect, which calendars_link
// offers when no calendar is connected.
const NOT_BUILDING = [
  "show_draft", "send_draft", "discard_draft", "vault_list", "vault_card",
  "calendar_events", "calendar_info", "add_calendar_event", "change_calendar_event", "delete_calendar_event", "answer_invitation",
  "search_email", "read_email", "mail_account", "mail_drafts", "organise_email", "mail_labels", "forward_email",
  "contacts_info", "contact_change", "find_contact",
  "list_drive_files", "create_drive_document", "bin_drive_file", "save_to_drive", "drive_find", "drive_read", "drive_change", "drive_comments",
  "github_search", "github_activity", "github_read", "github_comment", "github_code", "github_pulls", "github_issues", "github_find",
  "github_discussions", "github_change",
  "connected_app_actions", "use_connected_app",
  "open_web_page", "browser_tabs", "use_web_page", "sign_in_with_saved_login", "ask_for_login", "open_on_screen", "ask_for_help",
  "start_sign_in", "fill_sign_in_code", "connect_coding_account", "start_coding", "check_coding",
  "sedna_messages", "sedna_lists", "sedna_attachments", "sedna_draft", "sedna_mail", "sedna_sort", "sedna_assign", "sedna_contacts"
];

test("every kind of turn of a bot other than the Builder offers at most 128 tools at its most, 123 in an app's chat", () => {
  const counts = Object.fromEntries(Object.entries(KINDS).map(([kind, turn]) => [kind, toolsIn(turn, false).length]));
  assert.deepEqual(Object.entries(counts).filter(([, count]) => count > LIMIT), []);
  assert.equal(Math.max(...Object.values(counts)), 123);
});

test("the Builder making apps in its own chat offers at most 128 tools at its most: 86", () => {
  const building = toolsIn({ ...KINDS["a person's turn in their own chat with it, which it leads"], buildsApps: true }, true);
  assert.deepEqual([building.length <= LIMIT, building.length], [true, 86]);
});

test("the Builder making apps in its own chat has its role's tools alone: none of the home's accounts, the Vault, the computer or coding", () => {
  const leading = toolsIn(KINDS["a person's turn in their own chat with it, which it leads"], true);
  const building = toolsIn({ ...KINDS["a person's turn in their own chat with it, which it leads"], buildsApps: true }, true);
  assert.deepEqual(leading.filter((id) => !building.includes(id)), NOT_BUILDING);
  assert.deepEqual(building.filter((id) => !leading.includes(id)), []);
});
