import assert from "node:assert/strict";
import test from "node:test";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// D-255: every bot is told in its state note which calendars and address books are linked to the home, whose events
// and contacts it reads and changes as the home's records. The line is the apps' layers' own (homeLayers.js stateLine,
// proved in appsHomeLayers.integration.test.js), read through the turn's reader, and comes right after the home's
// connected accounts; a home with none linked has no line (botTurnsStart.test.js's whole note).

const SEAT = Object.freeze({
  id: "7",
  name: "Juno",
  workspace_id: "1",
  user_id: "10",
  chat_id: "3",
  chat_bot_id: "30",
  waiting_task: null,
  chat: { id: "3", kind: "public", title: "Trip", everyone: false, direct_bot_id: null, app_id: null, bot_app_id: null }
});
const PRESENT = Object.freeze({ people: [{ user_id: "10", name: "Ada" }], bots: [{ bot_id: "7", chat_bot_id: "30", name: "Juno" }] });
const LINKED = "Linked to the home (everyone in it sees them; Mercbot keeps them in step): calendars Family (pat@example.com).";

test("a bot's state note names the calendars and address books linked to the home, after its connected accounts", async () => {
  const doubles = turnDoubles({});
  const asked = [];
  const turns = createBotTurns({
    ...doubles,
    knowledge: { forTurn: async () => null, stateLines: async () => [], toolsFor: () => ({}) },
    roomsMemory: { stateLines: async () => [] },
    commonKnowledge: { stateLines: async () => [] },
    botNotes: { stateLines: async () => [] },
    apps: {
      ...doubles.apps,
      layers: {
        ...doubles.apps.layers,
        stateLine: async (call) => {
          asked.push(call);
          return LINKED;
        }
      }
    },
    requests: {},
    cards: {}
  });
  const call = { context: { reader: "Juno in Trip, for Ada" } };
  const state = await turns.currentState(SEAT, [], { timeZone: "UTC", present: PRESENT, builder: null, leader: null }, call);
  const lines = state.split("\n");
  const accounts = lines.findIndex((line) => line.startsWith("- The home's connected accounts"));
  assert.equal(lines[accounts + 1], `- ${LINKED}`);
  assert.deepEqual(asked, [call], "read once, through the turn's reader");
});
