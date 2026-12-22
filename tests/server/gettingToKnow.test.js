import assert from "node:assert/strict";
import test from "node:test";
import { GETTING_TO_KNOW, gettingToKnowLines, gettingToKnowTools } from "../../packages/bots/src/server/gettingToKnow.js";
import { ONBOARDING_STEPS } from "../../packages/bots/src/server/onboarding.js";

// Amazing mode's welcome (D-322): the main bot's hello opens a chat that is then the bot's own conversation, getting to
// know the person with a brief in its state note and no script, and tools to take its name, set the home's tone and say
// it's done. A paused home (no model) says a standard hello.

test("amazing mode's welcome says hello, then moves the chat to getting to know the person", async () => {
  const step = await ONBOARDING_STEPS["amazing-start"]({ firstName: "Sam", bot: { id: "1", name: "Mercbot" }, model: null });
  assert.deepEqual(step, {
    next: GETTING_TO_KNOW,
    messages: [{ kind: "text", role: "bot", body: { text: "Hi Sam! I've just moved in, and I'm here to help with anything." } }]
  });
});

test("the brief names what's worth finding out, in a friend's way, with no script and no direct questions", () => {
  const brief = gettingToKnowLines({ botName: "Mercbot", firstName: "Sam" }).join("\n");
  for (const said of ["your very first chat with Sam", "There's no script", "Ask nothing directly", "call_me", "set_home_tone",
    "what this place is for", "suggest_connect", "offer one service at a time, the one that fits what they said they use",
    "ask with ask_with_options first", "getting_to_know_done"]) {
    assert.ok(brief.includes(said), `the brief says "${said}"`);
  }
});

test("the tools take the bot's name, the home's tone and the end of getting to know, each through its act", async () => {
  const acted = [];
  const tools = gettingToKnowTools({
    rename: async (input) => acted.push(["rename", input]),
    changeTone: async (input) => acted.push(["tone", input]),
    done: async () => acted.push(["done"])
  });
  assert.deepEqual(Object.values(tools).map((tool) => tool.id), ["call_me", "set_home_tone", "getting_to_know_done"]);
  await tools.callMe.execute({ name: "Puff" });
  await tools.homeTone.execute({ tone: "playful" });
  await tools.gettingToKnowDone.execute({});
  assert.deepEqual(acted, [["rename", { name: "Puff" }], ["tone", { tone: "playful" }], ["done"]]);
});
