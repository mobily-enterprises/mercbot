import assert from "node:assert/strict";
import test from "node:test";
import { REASONING } from "@jskit-ai/agent/server";
import { BUILDER_REASONING, toModelHistory } from "../../packages/bots/src/server/botAgent.js";
import { buildBuilderTools } from "../../packages/bots/src/server/builderTools.js";
import { buildSkillTools } from "../../packages/bots/src/server/skillTools.js";

// D-190: the Builder builds an app only from its guide read in full in the same reply. In production (1 Dec) it built
// an app that broke the guide's rules: it had read "Building apps" in an earlier reply, and later replies see only the
// first 6,000 of that read's 69,000 characters, so it worked from the start of the guide and took it for all of it.

function builder() {
  const made = [];
  const skillsRead = new Set();
  const apps = {
    registry: {}, gate: {}, scripts: {}, runtime: {}, trial: {}, views: {},
    apps: { createApp: async (_actor, input) => (made.push(input), { slug: "queue" }) }
  };
  const tools = buildBuilderTools({
    apps, call: {}, actor: async () => ({ type: "bot", id: "35", name: "Mercbot" }), ctx: async () => ({}),
    failed: (error) => ({ error: error.message }), after: [], scriptModel: async () => ({}), fileAt: async () => null, privateChat: false, skillsRead
  });
  const skills = buildSkillTools({
    bots: {}, integrations: { skills: async () => [] }, botSkills: [], botId: "35", userId: "7", personInChat: true,
    attempt: async () => ({}), postLead: async () => {}, call: {}, skillsRead
  });
  return { tools, skills, made };
}

test("the Builder can't make or save an app until it has read its guide in this reply", async () => {
  const { tools, skills, made } = builder();
  const refused = await tools.appCreate.execute({ name: "Social posting queue" });
  assert.deepEqual(refused, {
    status: "not saved",
    error: "Read the skill \"Building apps\" with read_skill first, in this reply: an app is built only from its rules, in full. " +
      "An earlier reply's reading doesn't count: you only see the start of it now. Then build the app again from them."
  });
  assert.deepEqual(await tools.appSaveDraft.execute({ slug: "queue", definition: {}, summary: "First" }), refused);
  assert.deepEqual(made, [], "nothing made");

  await skills.readSkill.execute({ acknowledgement: "Reading my guide.", name: "Pictures" });
  assert.deepEqual(await tools.appCreate.execute({ name: "Social posting queue" }), refused, "another skill isn't the guide");
  const guide = await skills.readSkill.execute({ acknowledgement: "Reading my guide.", name: "Building apps" });
  const { readFile } = await import("node:fs/promises");
  const file = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  assert.equal(guide.instructions, file.split(/^---$/mu).slice(1).join("---").trim(), "the whole guide comes back");
  assert.deepEqual(await tools.appCreate.execute({ name: "Social posting queue" }), { status: "created", slug: "queue" });
});

test("a skill read in an earlier reply stays whole in the history; other long results are still cut", () => {
  const long = "x".repeat(20000);
  const reply = {
    id: "570", role: "bot", kind: "text", authorBotId: "35",
    body: {
      text: "Done.",
      transcript: [{
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "a", toolName: "readSkill", output: { type: "json", value: { name: "Building apps", instructions: long } } },
          { type: "tool-result", toolCallId: "b", toolName: "readFile", output: { type: "text", value: long } }
        ]
      }]
    }
  };
  const [{ content: [skill, file] }] = toModelHistory([reply], { botId: "35" });
  assert.equal(skill.output.value.instructions, long, "the guide, all of it");
  assert.equal(file.output.value, `${"x".repeat(6000)}… [the rest of this result is no longer shown]`);
});

// D-191: the Builder thinks with DeepSeek's most effort; every other bot keeps JSKIT's.
test("the Builder thinks at DeepSeek's max, and other bots at JSKIT's high", () => {
  assert.equal(BUILDER_REASONING.deepseek.reasoningEffort, "max");
  assert.equal(REASONING.on.deepseek.reasoningEffort, "high");
  assert.deepEqual(BUILDER_REASONING.anthropic, REASONING.on.anthropic);
});
