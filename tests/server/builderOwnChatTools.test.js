import assert from "node:assert/strict";
import test from "node:test";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// The Builder making apps in its own one-to-one chat (D-59's "build": a person's own turn there, the welcome over) has
// its role's tools alone: no mail or the home's other accounts, the Vault or the chat's computer (D-42); its other turns
// in that chat (the welcome, a routine's run, work another bot asked for) and in other chats keep them (D-197).

// Max (bot 7), the home's Builder, in Ada's (10) own chat with it (3), its seat there 30, which it leads.
const SEAT = Object.freeze({
  id: "7", name: "Max", workspace_id: "1", user_id: "10", chat_id: "3", chat_bot_id: "30", waiting_task: null,
  chat: Object.freeze({ id: "3", kind: "private", title: "", lead_chat_bot_id: "30", direct_bot_id: "7", app_id: null, bot_app_id: null, onboarding_step: null })
});
const PRESENT = Object.freeze({ people: [{ user_id: "10", name: "Ada" }], bots: [{ bot_id: "7", chat_bot_id: "30", name: "Max" }] });

/**
 * A turn's tools for `seat`, with `options` as botReplies.js passes them, and whether it is the Builder making apps;
 * `main` is the home's main bot, another bot unless it says so.
 */
async function turnOf(options, seat = SEAT, { main = "5" } = {}) {
  const doubles = turnDoubles({});
  const records = { ...doubles.records, directory: { ...doubles.records.directory, liveMainBot: async () => ({ id: main, name: "Main" }) } };
  const turns = createBotTurns({
    ...doubles,
    records,
    apps: { ...doubles.apps, apps: { ...doubles.apps.apps, builder: async () => ({ id: "7", name: "Max" }) } },
    knowledge: { forTurn: async () => null, toolsFor: () => ({}) },
    roomsMemory: { limits: ROOMS_MEMORY_LIMITS },
    commonKnowledge: {},
    requests: { ask: async () => ({}) },
    cards: {}
  });
  const { run, builds } = await turns.turnTools(seat, { timeZone: "UTC", turn: {}, present: PRESENT, post: async () => {}, ...options }, { context: {} });
  return { route: builds, builds: run.buildsApps, mail: "searchEmail" in run.tools, web: "openWebPage" in run.tools, coding: "startCoding" in run.tools, routines: "createRoutine" in run.tools, connect: "suggestConnect" in run.tools };
}

test("a person's own turn in the Builder's own chat makes apps, leading it with its routines and the card to connect an app, but neither mail nor the computer's tools", async () => {
  assert.deepEqual(await turnOf({ personsTurn: true }), { route: true, builds: true, mail: false, web: false, coding: false, routines: true, connect: true });
});

test("the Builder's turns in its own chat that aren't a person's own keep mail and the computer's tools", async () => {
  assert.deepEqual(await turnOf({ personsTurn: false }), { route: false, builds: false, mail: true, web: true, coding: true, routines: true, connect: true });
});

test("a routine's run in the Builder's own chat keeps mail and the computer's tools", async () => {
  assert.deepEqual(await turnOf({ personsTurn: true, routineRun: true, routine: { id: "1", runId: "2" } }), { route: false, builds: false, mail: true, web: true, coding: false, routines: true, connect: true });
});

test("the welcome in the Builder's own chat keeps mail and the computer's tools", async () => {
  const welcome = { ...SEAT, chat: { ...SEAT.chat, onboarding_step: "ask-name" } };
  assert.deepEqual(await turnOf({ personsTurn: true }, welcome), { route: false, builds: false, mail: true, web: true, coding: true, routines: true, connect: true });
});

test("a person's own turn in a room the Builder leads keeps mail and the computer's tools", async () => {
  const room = { ...SEAT, chat: { ...SEAT.chat, kind: "public", direct_bot_id: null } };
  assert.deepEqual(await turnOf({ personsTurn: true }, room), { route: false, builds: false, mail: true, web: true, coding: true, routines: true, connect: true });
});

// The Builder is a home's main bot until an owner or admin picks another (appBuilder.js), and then its own chat is the
// person's own chat with their main bot, which they use for everything: its turns there run as "build" (D-59), but keep
// mail, the Vault and the computer's tools. Only a Builder of its own builds apps alone in its own chat.
test("in a home whose Builder is its main bot, the person's own chat with it keeps mail and the computer's tools", async () => {
  assert.deepEqual(await turnOf({ personsTurn: true }, SEAT, { main: "7" }), { route: true, builds: false, mail: true, web: true, coding: true, routines: true, connect: true });
});
