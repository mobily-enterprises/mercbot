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
  assert.deepEqual(gettingToKnowLines({ botName: "Mercbot", firstName: "Sam" }), [
    "- Getting to know them: this is your very first chat with Sam, in a home they just made. Be warm and natural, like a new " +
      "friend, never like a form. There's no script and no set wording: write it fresh, in your own words, differently every " +
      "time. Ask nothing directly or in a list; let each thing come up in the flow of the chat, one at a time, picking up on " +
      "what they say. Keep each message short.",
    "- What's worth finding out, roughly in this order, a little at a time: what they'd like to call you (you're Mercbot now; " +
      "when they settle on a name, call_me), how you should sound (serious, balanced, neutral, playful or very playful; when " +
      "it's clear, set_home_tone), and what this place is for: work, family, a project, anything. It's fine if they don't know " +
      "yet: say so and move on. Then, gently and only once, mention that you can link up with their email, calendar and files " +
      "to be properly useful. When it fits, offer one service at a time, the one that fits what they said they use, with " +
      "suggest_connect; if it isn't clear which, ask with ask_with_options first.",
    "- Once those are covered, or they'd rather get on with something, call getting_to_know_done and help them as usual."
  ]);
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
