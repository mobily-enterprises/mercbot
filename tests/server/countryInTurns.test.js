import assert from "node:assert/strict";
import test from "node:test";
import { instructionsFor } from "../../packages/bots/src/server/botAgent.js";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// Every bot leans local by its person's country: the state note says the country of the person the turn is for (the
// seat's person, in a person's turn, a routine's run and a request's alike), read once a turn by their id; a person
// who hasn't said has no line. The instructions, the same for every bot, say once how to lean on it.

// Juno (bot 7) in the public chat "Trip" (3), its seat there 30, working for Ada (10).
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

/** The state note's lines for Juno's turn for Ada, whose country is `country` (null: none), and whom it was read for. */
async function stateFor(country) {
  const asked = [];
  const turns = createBotTurns({
    ...turnDoubles({}),
    knowledge: { forTurn: async () => null, stateLines: async () => [], toolsFor: () => ({}) },
    roomsMemory: { stateLines: async () => [] },
    commonKnowledge: { stateLines: async () => [] },
    botNotes: { stateLines: async () => [] },
    countries: {
      countryOf: async (userId) => {
        asked.push(userId);
        return country;
      }
    },
    requests: {},
    cards: {}
  });
  const state = await turns.currentState(SEAT, [], { timeZone: "Europe/Rome", present: PRESENT, builder: null, leader: null }, { context: {} });
  return { lines: state.split("\n"), asked };
}

test("the state note says the person's country, by name and code, right after their time zone, read once by their id", async () => {
  const { lines, asked } = await stateFor("IT");
  const zone = lines.findIndex((line) => line.startsWith("- Their time zone:"));
  assert.equal(lines[zone + 1], "- Their country: Italy (IT).");
  assert.deepEqual(asked, ["10"]);
});

test("a person who hasn't given a country has no country line", async () => {
  const { lines, asked } = await stateFor(null);
  assert.deepEqual(lines.filter((line) => line.startsWith("- Their country")), []);
  assert.deepEqual(asked, ["10"]);
});

test("the instructions, the same for every bot, say once to lean on the person's country", () => {
  const sentence = "Lean on the person's country: local sources, units, prices, laws, holidays and spelling first, unless they ask otherwise.";
  assert.equal(instructionsFor().split("\n").filter((line) => line === sentence).length, 1);
});
