import assert from "node:assert/strict";
import test from "node:test";
import { PERSONS_OWN_TOOLS, buildTools, inBotsWork } from "../../packages/bots/src/server/botTools.js";
import { commonKnowledgeToolsFor } from "../../packages/bots/src/server/commonKnowledge.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { roomsMemoryToolsFor } from "../../packages/bots/src/server/roomsMemoryTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// Work another bot asked for (viaBot, D-46: a bot hearing back from its request, or working on one in its own chat)
// offers the tools only the person's own turn may use, word for word, so its request starts as the person's own turn's
// does and shares the warm-up's start (D-274, sharedStartAcrossHomes.integration.test.js). Each refuses there, in plain
// words, and does nothing: no card, no line, no step, and nothing it would reach is asked.

const SEAT = Object.freeze({
  id: "7", workspace_id: "11", user_id: "12", name: "Longhand", chat_id: "14", chat_bot_id: "9", chat: Object.freeze({ id: "14", kind: "private", direct_bot_id: "7" })
});

/** Anything a refused tool would reach: each call to it is noted, and fails the test's "nothing done". */
function reached(touched) {
  return new Proxy({}, { get: (_target, name) => (typeof name === "string" && name !== "then" ? (...args) => (touched.push([name, ...args]), touched) : undefined) });
}

/** A bot's turn in its private chat, in work another bot asked for (`viaBot`) or the person's own. */
function turnOf(viaBot) {
  const touched = [];
  const run = buildTools(turnDoubles({
    seat: SEAT,
    viaBot,
    goalOperations: viaBot ? null : { create: reached(touched).create, get: reached(touched).get, update: reached(touched).update },
    roomsMemoryTools: roomsMemoryToolsFor({ records: reached(touched), roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, seat: SEAT, turn: { remembers: true, tells: true, timeZone: "UTC" }, call: {} }),
    commonKnowledgeTools: commonKnowledgeToolsFor({ turn: { tells: true, home: "Inkwell" }, withoutSecrets: async (text) => text })
  }));
  return { run, touched };
}

/** A valid input for each tool, as its schema reads it. */
const INPUTS = Object.freeze({
  read_further_back: { messages: 10 },
  share_common_knowledge: { text: "The shop is closed on Mondays." },
  change_additions: { additions: "Sign off as Longhand." },
  start_room: { title: "Spring posts", bots: ["Planner"], brief: "Plan the spring posts." },
  create_goal: { goal: "Publish the spring post" },
  get_goal: {},
  update_goal: { status: "done" },
  start_sign_in: { site: "example.com" },
  fill_sign_in_code: { site: "example.com" },
  connect_coding_account: { kind: "github" },
  start_coding: { task: "Fix the typo" },
  check_coding: {}
});

const byId = (tools) => new Map(Object.values(tools).map((tool) => [tool.id, tool]));

test("work another bot asked for offers every tool only the person's own turn may use, word for word as that turn does", () => {
  const own = byId(turnOf(false).run.tools);
  const asked = byId(turnOf(true).run.tools);
  for (const id of PERSONS_OWN_TOOLS) {
    assert.ok(asked.has(id), `${id} is offered`);
    assert.equal(asked.get(id).description, own.get(id).description, `${id}'s words`);
  }
});

for (const id of PERSONS_OWN_TOOLS) {
  test(`${id} in work another bot asked for is refused in plain words, and nothing is done`, async () => {
    const { run, touched } = turnOf(true);
    const answer = await byId(run.tools).get(id).execute(INPUTS[id], {});
    assert.deepEqual(answer, { error: `${id} isn't available in work another bot asked for: only the person's own turn can use it. Do the job without it, or say what's needed.` });
    assert.equal(answer.error, inBotsWork(id));
    assert.deepEqual([touched, run.before, run.after, run.attempted], [[], [], [], []], "nothing reached, no line, no card, no step");
  });
}
