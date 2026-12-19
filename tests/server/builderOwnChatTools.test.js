import assert from "node:assert/strict";
import test from "node:test";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// The Builder making apps in its own one-to-one chat (D-59's "build": a person's own turn there, the welcome over) has
// its role's tools alone: no mail or the home's other accounts, the Vault or the chat's computer (D-42). Its other turns
// (the welcome, a routine's run, work another bot asked for, rooms, an app's chat) have one set of their own, the same from
// turn to turn: its role's tools and, where it leads the chat, the chat's computer (D-197), still without the home's
// accounts or the Vault (19 Dec 2026), which the home's main bot uses.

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
  const { run, builds, isBuilder } = await turns.turnTools(seat, { timeZone: "UTC", turn: {}, present: PRESENT, post: async () => {}, ...options }, { context: {} });
  return {
    route: builds, builds: run.buildsApps, role: run.buildersRole, mail: "searchEmail" in run.tools, web: "openWebPage" in run.tools,
    coding: "startCoding" in run.tools, routines: "createRoutine" in run.tools, connect: "suggestConnect" in run.tools,
    // The Builder's own tools and Mercbot's note on its work as the Builder (botAgent.js botNotes), and the hand-off to Making apps.
    building: "appCreate" in run.tools, note: isBuilder, handOff: "makeAppInMakingApps" in run.tools
  };
}

test("a person's own turn in the Builder's own chat makes apps, leading it with its routines and the card to connect an app, but neither mail nor the computer's tools", async () => {
  assert.deepEqual(await turnOf({ personsTurn: true }), { route: true, builds: true, role: true, mail: false, web: false, coding: false, routines: true, connect: true, building: true, note: true, handOff: false });
});

test("the Builder's turns in its own chat that aren't a person's own have the computer's tools but no mail", async () => {
  assert.deepEqual(await turnOf({ personsTurn: false }), { route: false, builds: false, role: true, mail: false, web: true, coding: true, routines: true, connect: true, building: true, note: true, handOff: false });
});

test("a routine's run in the Builder's own chat has the web but no mail, nor sign-ins or coding", async () => {
  assert.deepEqual(await turnOf({ personsTurn: true, routineRun: true, routine: { id: "1", runId: "2" } }), { route: false, builds: false, role: true, mail: false, web: true, coding: false, routines: true, connect: true, building: true, note: true, handOff: false });
});

test("the welcome in the Builder's own chat has the computer's tools but no mail", async () => {
  const welcome = { ...SEAT, chat: { ...SEAT.chat, onboarding_step: "ask-name" } };
  assert.deepEqual(await turnOf({ personsTurn: true }, welcome), { route: false, builds: false, role: true, mail: false, web: true, coding: true, routines: true, connect: true, building: true, note: true, handOff: false });
});

test("a person's own turn in a room the Builder leads has the computer's tools but no mail", async () => {
  const room = { ...SEAT, chat: { ...SEAT.chat, kind: "public", direct_bot_id: null } };
  assert.deepEqual(await turnOf({ personsTurn: true }, room), { route: false, builds: false, role: true, mail: false, web: true, coding: true, routines: true, connect: true, building: true, note: true, handOff: false });
});

test("a person's own turn in a room another bot leads has neither mail nor the computer's tools", async () => {
  const room = { ...SEAT, chat: { ...SEAT.chat, kind: "public", direct_bot_id: null, lead_chat_bot_id: "31" } };
  const present = { ...PRESENT, bots: [...PRESENT.bots, { bot_id: "8", chat_bot_id: "31", name: "Juno" }] };
  assert.deepEqual(await turnOf({ personsTurn: true, present }, room), { route: false, builds: false, role: true, mail: false, web: false, coding: false, routines: false, connect: true, building: true, note: true, handOff: false });
});

test("another bot's request to the Builder in a room it leads has the computer's tools but no mail", async () => {
  const room = { ...SEAT, chat: { ...SEAT.chat, kind: "public", direct_bot_id: null } };
  assert.deepEqual(await turnOf({ turn: { viaBot: true } }, room), { route: false, builds: false, role: true, mail: false, web: true, coding: true, routines: true, connect: true, building: true, note: true, handOff: false });
});

test("a person's own turn in an app's chat with the Builder has the computer's tools but no mail", async () => {
  const appChat = { ...SEAT, chat: { ...SEAT.chat, direct_bot_id: null, app_id: "9" } };
  assert.deepEqual(await turnOf({ personsTurn: true }, appChat), { route: false, builds: false, role: true, mail: false, web: true, coding: true, routines: true, connect: true, building: true, note: true, handOff: false });
});

// A home whose Builder is its main bot (the owner, 19 Dec 2026): that bot makes apps in each person's Making apps chat with
// it (chats.making_apps_bot_id), as a Builder of its own does in its own chat, and is the main bot everywhere else, with
// the main bot's tools, no Builder's own tools or note, and the hand-off to Making apps. An app's chat with it carries on
// as a Builder's other turns.
const MAKING_APPS = Object.freeze({ ...SEAT, chat: Object.freeze({ ...SEAT.chat, title: "Making apps", direct_bot_id: null, making_apps_bot_id: "7" }) });
const MAIN_BOT = { route: false, builds: false, role: false, mail: true, web: true, coding: true, routines: true, connect: true, building: false, note: false, handOff: true };

test("a person's own turn in their Making apps chat with a Builder that is the main bot makes apps, with neither mail nor the computer's tools", async () => {
  assert.deepEqual(await turnOf({ personsTurn: true }, MAKING_APPS, { main: "7" }), {
    route: true, builds: true, role: true, mail: false, web: false, coding: false, routines: true, connect: true, building: true, note: true, handOff: false
  });
});

test("in a home whose Builder is its main bot, the person's own chat with it is the main bot's, with the hand-off to Making apps", async () => {
  assert.deepEqual(await turnOf({ personsTurn: true }, SEAT, { main: "7" }), MAIN_BOT);
});

test("in a home whose Builder is its main bot, a room it leads is the main bot's, with the hand-off to Making apps", async () => {
  const room = { ...SEAT, chat: { ...SEAT.chat, kind: "public", direct_bot_id: null } };
  assert.deepEqual(await turnOf({ personsTurn: true }, room, { main: "7" }), MAIN_BOT);
});

test("in a home whose Builder is its main bot, a routine's run in a Making apps chat is the main bot's", async () => {
  assert.deepEqual(await turnOf({ personsTurn: true, routineRun: true, routine: { id: "1", runId: "2" } }, MAKING_APPS, { main: "7" }), { ...MAIN_BOT, coding: false });
});

test("in a home whose Builder is its main bot, another bot's request to it is the main bot's, with the hand-off to Making apps", async () => {
  const room = { ...SEAT, chat: { ...SEAT.chat, kind: "public", direct_bot_id: null } };
  assert.deepEqual(await turnOf({ turn: { viaBot: true } }, room, { main: "7" }), MAIN_BOT);
});

test("in a home whose Builder is its main bot, an app's chat with it has a Builder's role set, as a Builder of its own's app chats have", async () => {
  const appChat = { ...SEAT, chat: { ...SEAT.chat, direct_bot_id: null, app_id: "9" } };
  assert.deepEqual(await turnOf({ personsTurn: true }, appChat, { main: "7" }), {
    route: false, builds: false, role: true, mail: false, web: true, coding: true, routines: true, connect: true, building: true, note: true, handOff: false
  });
});
