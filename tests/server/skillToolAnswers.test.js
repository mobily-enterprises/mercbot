import assert from "node:assert/strict";
import test from "node:test";
import { buildSkillTools } from "../../packages/bots/src/server/skillTools.js";

// What save_skill and delete_skill answer the bot (skillTools.js, D-98): a new skill saved, with what to do next, and a
// skill of the person's named that they don't have, refused with nothing written. The person's own skills are at the
// edge, answered as integrations keeps them: Pat has "Weekly report".

/** Pat's skill tools, with each change made to their skills kept in `changes`. */
function skillTools() {
  const changes = [];
  const own = [{ id: "31", name: "Weekly report", description: "Builds my weekly report", instructions: "1. Gather the week." }];
  const integrations = {
    skillNamed: async (name) => own.find((skill) => skill.name.toLowerCase() === String(name).toLowerCase()) ?? null,
    createSkill: async (skill) => {
      changes.push(["create", skill]);
      return { id: "32", ...skill };
    },
    updateSkill: async (id, skill) => {
      changes.push(["update", id, skill]);
      return { skill: { id, ...skill } };
    },
    deleteSkill: async (id) => {
      changes.push(["delete", id]);
    }
  };
  const tools = buildSkillTools({
    bots: {},
    integrations,
    botSkills: [],
    botId: "3",
    userId: "7",
    personInChat: false,
    attempt: async () => ({}),
    postLead: async () => {},
    call: {}
  });
  return { tools, changes };
}

const MONTHLY = { name: "Monthly report", description: "Builds my monthly report", instructions: "1. Gather the month." };

test("save_skill saves a new skill and tells the bot to offer a test run rather than run it", async () => {
  const { tools, changes } = skillTools();
  assert.deepEqual(await tools.saveSkill.execute(MONTHLY), { status: "saved", name: "Monthly report", note: "Don't run it now; offer a test run." });
  assert.deepEqual(changes, [["create", MONTHLY]]);
});

test("save_skill replacing a skill the person doesn't have is refused, and nothing is saved", async () => {
  const { tools, changes } = skillTools();
  assert.deepEqual(await tools.saveSkill.execute({ ...MONTHLY, replaces: "Quarterly report" }), {
    error: "There's no skill of theirs called \"Quarterly report\"."
  });
  assert.deepEqual(changes, []);
});

test("delete_skill of a skill the person doesn't have is refused, and nothing is deleted", async () => {
  const { tools, changes } = skillTools();
  assert.deepEqual(await tools.deleteSkill.execute({ name: "Quarterly report" }), { error: "There's no skill of theirs called \"Quarterly report\"." });
  assert.deepEqual(changes, []);
});
