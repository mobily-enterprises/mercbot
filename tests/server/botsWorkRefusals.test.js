import assert from "node:assert/strict";
import test from "node:test";
import { PERSONS_OWN_TOOLS, buildTools, inBotsWork } from "../../packages/bots/src/server/botTools.js";
import { botNotesToolsFor } from "../../packages/bots/src/server/botNotes.js";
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

/** The person's own skills (integrations' skill store), holding "Weekly invoices" (id 4), each call noted in `touched`. */
function skillStore(touched) {
  const note = (name, answer) => async (...args) => (touched.push([name, args[0]]), answer(...args));
  return {
    skillNamed: note("skillNamed", (name) => (name === "Weekly invoices" ? { id: "4", name } : null)),
    createSkill: note("createSkill", (skill) => ({ id: "5", ...skill })),
    updateSkill: note("updateSkill", (id, skill) => ({ skill: { id, ...skill } })),
    deleteSkill: note("deleteSkill", () => true)
  };
}

/**
 * A bot's turn in its private chat, in work another bot asked for (`viaBot`) or the person's own; `work` sets a
 * routine's run (`routineRun`) or an app's task (`appsVia`) instead.
 */
function turnOf(viaBot, work = {}) {
  const touched = [];
  const run = buildTools(turnDoubles({
    seat: SEAT,
    viaBot,
    ...work,
    integrations: skillStore(touched),
    goalOperations: viaBot ? null : { create: reached(touched).create, get: reached(touched).get, update: reached(touched).update },
    roomsMemoryTools: roomsMemoryToolsFor({ records: reached(touched), roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, seat: SEAT, turn: { remembers: true, tells: true, timeZone: "UTC" }, call: {} }),
    commonKnowledgeTools: commonKnowledgeToolsFor({ turn: { tells: true, home: "Inkwell" }, withoutSecrets: async (text) => text }),
    botNotesTools: botNotesToolsFor({
      records: reached(touched), seat: SEAT, turn: { notes: true, person: SEAT.user_id }, call: {}, home: () => ({}), withoutSecrets: async (text) => text
    })
  }));
  return { run, touched };
}

/** A valid input for each tool, as its schema reads it. */
const INPUTS = Object.freeze({
  read_further_back: { messages: 10 },
  share_common_knowledge: { text: "The shop is closed on Mondays." },
  remember: { text: "The shop is closed on Mondays." },
  forget: { note: "3" },
  change_additions: { additions: "Sign off as Longhand." },
  start_room: { title: "Spring posts", bots: ["Planner"], brief: "Plan the spring posts." },
  create_goal: { goal: "Publish the spring post" },
  get_goal: {},
  update_goal: { status: "done" },
  start_sign_in: { site: "example.com" },
  fill_sign_in_code: { site: "example.com" },
  connect_coding_account: { kind: "github" },
  start_coding: { task: "Fix the typo" },
  check_coding: {},
  save_skill: { name: "Weekly invoices", description: "Sends the week's invoices", instructions: "Open the invoices app and send each unpaid one." },
  delete_skill: { name: "Weekly invoices" },
  manage: { action: "rename_room", name: "Spring posts" },
  suggest_replies: { suggestions: ["Make an app"] }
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

// suggest_replies is a person's own turn's alone (cardTools.js): a routine's run and an app's task don't offer it at all.
test("a routine's run and an app's task offer no suggest_replies, which the person's own turn does", () => {
  const has = (viaBot, work) => byId(turnOf(viaBot, work).run.tools).has("suggest_replies");
  assert.deepEqual([has(false), has(false, { routineRun: true }), has(false, { routineRun: true, appsVia: { kind: "task", botId: SEAT.id } })], [true, false, false]);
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

// save_skill and delete_skill change the person's own skills, so only the person's own turn may use them (2026-12-12):
// work another bot asked for, a routine's run and an app's task each offer them word for word and refuse them in words,
// and the person's skills are never asked for, made, changed or deleted.
const SKILL_CHANGES = Object.freeze(["save_skill", "delete_skill"]);

test("save_skill and delete_skill are tools only the person's own turn may use", () => {
  assert.deepEqual(SKILL_CHANGES.filter((id) => !PERSONS_OWN_TOOLS.includes(id)), []);
});

const NOT_THEIR_TURN = Object.freeze([
  ["work another bot asked for", true, {}],
  ["a routine's run", false, { routineRun: true }],
  ["an app's task", false, { routineRun: true, appsVia: { kind: "task", botId: SEAT.id } }]
]);
for (const [work, viaBot, options] of NOT_THEIR_TURN) {
  for (const id of SKILL_CHANGES) {
    test(`${id} in ${work} is refused in plain words, and no skill is read or changed`, async () => {
      const own = byId(turnOf(false).run.tools).get(id);
      const { run, touched } = turnOf(viaBot, options);
      const tool = byId(run.tools).get(id);
      assert.equal(tool.description, own.description, "offered in the person's own turn's words");
      assert.deepEqual(await tool.execute(INPUTS[id], {}), {
        error: `${id} isn't available in ${work}: only the person's own turn can use it. Do the job without it, or say what's needed.`
      });
      assert.deepEqual([touched, run.before, run.after, run.attempted], [[], [], [], []], "nothing reached, no line, no card, no step");
    });
  }
}

test("in the person's own turn save_skill saves their skill, and delete_skill deletes it", async () => {
  const { run, touched } = turnOf(false);
  const tools = byId(run.tools);
  assert.deepEqual(await tools.get("save_skill").execute(INPUTS.save_skill, {}), { status: "saved", name: "Weekly invoices", note: "Don't run it now; offer a test run." });
  assert.deepEqual(await tools.get("delete_skill").execute(INPUTS.delete_skill, {}), { status: "deleted", name: "Weekly invoices" });
  assert.deepEqual(touched, [["createSkill", INPUTS.save_skill], ["skillNamed", "Weekly invoices"], ["deleteSkill", "4"]]);
});
