import assert from "node:assert/strict";
import test from "node:test";
import { ONBOARDING_STEPS } from "../../packages/bots/src/server/onboarding.js";

// A new bot's first question (onboarding.js "intro-ask"): one time in two it lets the person pick several options, and
// its subline says so; otherwise one pick and no subline. A paused home (no model) asks the standard question. The draw
// is Math.random's, held here.

const bot = { id: "21", name: "Juno" };
const OPTIONS = ["Research a topic", "Keep an eye on prices", "Sort out bookings"];

test("a new bot's first question drawn below one half takes several picks and says so", async (context) => {
  context.mock.method(Math, "random", () => 0);
  assert.deepEqual(await ONBOARDING_STEPS["intro-ask"]({ bot, model: null }), {
    next: null,
    messages: [{
      kind: "choice",
      role: "bot",
      body: {
        purpose: "first-task",
        question: "Where should I start helping?",
        subline: "Pick as many as you like",
        multi: true,
        options: OPTIONS,
        openOption: "Something else",
        chosen: null
      }
    }]
  });
});

test("a new bot's first question drawn at one half or above takes one pick, with no subline", async (context) => {
  context.mock.method(Math, "random", () => 0.99);
  assert.deepEqual(await ONBOARDING_STEPS["intro-ask"]({ bot, model: null }), {
    next: null,
    messages: [{
      kind: "choice",
      role: "bot",
      body: {
        purpose: "first-task",
        question: "Where should I start helping?",
        subline: "",
        multi: false,
        options: OPTIONS,
        openOption: "Something else",
        chosen: null
      }
    }]
  });
});
