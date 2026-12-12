import assert from "node:assert/strict";
import test from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { seedChat } from "../support/chatFixtures.mjs";
import { FREE_RECORDER, botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// What a discussion's Start press costs as its chat's bots grow (D-115, discussions.js claimSpeakers): the speakers'
// seats are read together, the same statements for 2 bots as for 8, and each bot's reply run is claimed on its own
// (agent-runtime's runs.claim takes one conversation at a time). Against the disposable test
// database, with a scripted reply; the meter prices nothing (D-272).

const NAMES = ["Ada", "Bo", "Cy", "Dot", "Eve", "Fay", "Gus", "Hal"];
// A run's claim (agent-runtime's runs.claim, for a run that is free) is a look for the run and its insert, the insert in
// a transaction of its own: the statements on agent_runs are the claims', and a transaction's BEGIN and COMMIT, whose
// own statements are what is counted, aren't counted apart.
const CLAIMS = /"agent_runs"/u;
const NOT_CLAIMS = /^(?![\s\S]*"agent_runs")(?!\s*(BEGIN|COMMIT);?\s*$)/iu;

/**
 * Pat's home with NAMES as Pat's bots, and the turns on records whose round, once a press has started it, waits to read
 * its card until the press has been counted (`gate.open()`): what a press sends is counted alone, never with its
 * round's statements.
 */
async function setup(context) {
  const gate = { open: null, held: null };
  const closeGate = () => {
    gate.held = new Promise((resolve) => {
      gate.open = resolve;
    });
  };
  closeGate();
  let reads = 0;
  const kit = await startChatTurns(context, {
    meter: { ...createMeter({ recorder: FREE_RECORDER }), pausedMessage: async () => null, estimateNano: async () => null },
    reply: async (bot) => ({ text: `${bot.name}: a point.`, transcript: [] }),
    // A press reads its card once (startRound); every read after it is its round's.
    records: (records) => ({
      ...records,
      messages: {
        ...records.messages,
        messageIn: async (...args) => {
          reads += 1;
          if (reads > 1) await gate.held;
          return records.messages.messageIn(...args);
        }
      }
    })
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const bots = await botsOf(kit, homeId, pat, NAMES);
  const as = kit.as(pat, homeId);
  /** Start pressed on a new discussion in a chat of the first `count` bots: its statements, apart and claims alone. */
  async function startWith(count) {
    const { id: chatId } = await seedChat(kit.knex, { homeId, people: [pat], bots: bots.slice(0, count), madeBy: pat });
    const { messages: [card] } = await kit.turns.chat.discuss(chatId, { question: "Paint the kitchen?" }, as);
    reads = 0;
    closeGate();
    const press = () => kit.turns.chat.startDiscussion(chatId, card.id, { rounds: 1, timeZone: "UTC" }, as);
    let claims = 0;
    const others = await queriesDuring(kit.knex, async () => {
      claims = await queriesDuring(kit.knex, press, { matching: CLAIMS });
    }, { matching: NOT_CLAIMS });
    gate.open();
    await kit.drain();
    const { body } = await kit.knex("messages").where({ id: card.id }).first();
    assert.equal(body.status, "waiting", `the round of ${count} bots ran to its end`);
    return { others, claims };
  }
  return { startWith };
}

test("Start reads a chat's speakers in the statements it takes for 2 bots when the chat has 8", async (context) => {
  const { startWith } = await setup(context);
  const few = await startWith(2);
  const many = await startWith(8);
  assert.equal(many.others, few.others, `8 bots' seats take the statements 2 bots' do (${few.others})`);
});

test("Start claims each speaking bot's reply run on its own, and nothing more", async (context) => {
  const { startWith } = await setup(context);
  // A free run's claim is its look and its insert: 2 bots' runs take 4 statements on agent_runs, 8 bots' 16.
  assert.deepEqual([(await startWith(2)).claims, (await startWith(8)).claims], [4, 16]);
});
