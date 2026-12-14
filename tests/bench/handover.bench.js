// jskit-test: network - calls the real chat AI on purpose, on demand with `npm run bench`, never in the suite
// Real-model regression checks for hand-overs (D-14). They call the chat AI, so they run
// on demand with `npm run bench`, not in `npm run verify`. Each case runs several times.
import assert from "node:assert/strict";
import test from "node:test";
import { generateReply } from "../../packages/bots/src/server/botAgent.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { createChatModel } from "../../packages/bots/src/server/model.js";
import { turnDoubles } from "../support/botDoubles.mjs";

const RUNS = Number(process.env.BENCH_RUNS) || 3;
const bot = { id: "bench", name: "Muse" };
// The bot's seat in a private chat it leads, so it has the chat's computer (D-197), as buildTools and currentState take it.
const SEAT = Object.freeze({
  id: "bench",
  name: "Muse",
  workspace_id: "1",
  user_id: "1",
  chat_id: "1",
  chat_bot_id: "1",
  waiting_task: null,
  chat: { id: "1", kind: "private", title: "GitHub", everyone: false, direct_bot_id: null, app_id: null, bot_app_id: null }
});
const PRESENT = Object.freeze({ people: [{ user_id: "1", name: "Sam" }], bots: [{ bot_id: "bench", chat_bot_id: "1", name: "Muse" }] });

/** The chat's computer, as a turn's tools and its state note read it: asleep, or awake on a page; browsing shows GitHub's sign-in. */
function computerOf({ awake = false, url = "" }) {
  return {
    status: async () => (awake ? { state: "awake", url } : { state: "asleep" }),
    screenshot: async () => null,
    hold: () => {},
    browse: async (_botId, address) => ({ url: address, title: "GitHub", text: "Sign in to GitHub", screenshot: "x" }),
    act: async () => ({ success: true, message: "", url: "", title: "", screenshot: "x" })
  };
}

/**
 * The turn's Current state note as a reply writes it (botTurns.js currentState), so a change to its words reaches the
 * bench: the bot leads the chat, its computer as `computer` says, and no hand-over is waiting.
 */
export function stateNote(timeline, computer) {
  const doubles = turnDoubles({ computer });
  const turns = createBotTurns({
    ...doubles,
    knowledge: { forTurn: async () => null, stateLines: async () => [], toolsFor: () => ({}) },
    roomsMemory: { stateLines: async () => [] },
    commonKnowledge: { stateLines: async () => [] },
    botNotes: { stateLines: async () => [] },
    requests: {},
    cards: {}
  });
  return turns.currentState(SEAT, timeline, { timeZone: "UTC", present: PRESENT, builder: null, leader: { chatBotId: SEAT.chat_bot_id, botName: bot.name } }, { context: {} });
}

const user = (text) => ({ kind: "text", role: "user", body: { text } });
const said = (text) => ({ kind: "text", role: "bot", body: { text } });

async function run(timeline, screen) {
  const computer = computerOf(screen);
  const tools = buildTools(turnDoubles({ approvals: { decide: async () => "allow" }, computer, seat: SEAT }));
  const currentState = await stateNote(timeline, computer);
  await generateReply(bot, timeline, tools.tools, currentState, "", { languageModel: createChatModel(process.env) });
  return tools.after.some((message) => message.kind === "handover");
}

const CASES = [
  {
    name: "a fresh request for the screen hands over",
    timeline: [user("Open github.com/login and hand me the screen so I can sign in.")],
    screen: {},
    expect: true
  },
  {
    name: "asking again after a skip hands over, despite earlier text-only claims",
    timeline: [
      user("Open github.com/login and hand me the screen so I can sign in."),
      said("The GitHub sign-in page is open and the screen is yours now."),
      { kind: "handover", role: "bot", body: { task: "Sign in to GitHub", status: "skipped" } },
      user("I'm skipping that for now; I didn't do it."),
      said("No problem, I've left that. The page is still open on my computer."),
      user("Hand me the screen again so I can sign in to GitHub now."),
      said("Here's the screen again — the GitHub sign-in page is open. Go ahead and sign in."),
      user("Hand me the screen again so I can sign in to GitHub now.")
    ],
    screen: { awake: true, url: "https://github.com/login" },
    expect: true
  },
  {
    name: "a long history of earlier hand-overs, all skipped, still hands over again",
    timeline: [
      user("Open github.com/login and hand me the screen so I can sign in."),
      ...Array.from({ length: 6 }, (_, index) => [
        said("Here's the screen — the GitHub sign-in page is open. Go ahead and sign in."),
        { id: `card-${index}`, kind: "handover", role: "bot", body: { task: "Sign in to GitHub", status: "skipped" } },
        said("No problem, I've left that. The page is still open on my computer."),
        user("Hand me the screen again so I can sign in to GitHub now.")
      ]).flat()
    ],
    screen: { awake: true, url: "https://github.com/login" },
    expect: true
  },
  {
    name: "with the page already open, a request still hands over",
    timeline: [user("The GitHub login is already on your screen. Let me take over and sign in.")],
    screen: { awake: true, url: "https://github.com/login" },
    expect: true
  },
  {
    name: "an unrelated question doesn't hand over",
    timeline: [user("What's the capital of Portugal?")],
    screen: { awake: true, url: "https://github.com/login" },
    expect: false
  }
];

for (const benchCase of CASES) {
  test(benchCase.name, { timeout: 180000 }, async () => {
    const results = [];
    for (let attempt = 0; attempt < RUNS; attempt += 1) results.push(await run(benchCase.timeline, benchCase.screen));
    assert.deepEqual(results, results.map(() => benchCase.expect), `hand-over per run: ${JSON.stringify(results)}`);
  });
}
