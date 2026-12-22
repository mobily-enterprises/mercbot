import assert from "node:assert/strict";
import test from "node:test";
import { sameGist } from "@jskit-ai/agent/server";
import { __testables as botAgentTestables } from "../../packages/bots/src/server/botAgent.js";
import { previewOf, toBot } from "../../packages/bots/src/server/botRows.js";
import {
  DEFAULT_BOT_NAME,
  DESCRIBE,
  NO_BOTS,
  ONBOARDING_STEPS,
  SHOW_TEAMS,
  __testables,
  firstNameOf
} from "../../packages/bots/src/server/onboarding.js";

const { stripNotes } = botAgentTestables;

const { pickNameOptions } = __testables;

test("name options are two distinct ideas plus the default name", (context) => {
  // The same draw twice still gives two ideas: the first is taken out before the second is drawn.
  context.mock.method(Math, "random", () => 0);
  assert.deepEqual(pickNameOptions(), ["Juno", "Milo", DEFAULT_BOT_NAME]);
  context.mock.method(Math, "random", () => 0.99);
  assert.deepEqual(pickNameOptions(), ["Theo", "Wren", DEFAULT_BOT_NAME]);
});

test("first name comes from the account's display name", () => {
  assert.equal(firstNameOf("ada lovelace"), "Ada");
  assert.equal(firstNameOf("sam.rivera"), "Sam");
  assert.equal(firstNameOf(""), "there");
});

test("onboarding steps run in their order and end", () => {
  const order = [];
  let step = "start";
  while (step) {
    order.push(step);
    const result = ONBOARDING_STEPS[step]({ firstName: "Ada", chosenName: "Juno" });
    step = step === "start" ? "confirm" : result.next;
    if (order.length > 10) throw new Error("onboarding does not end");
  }
  assert.deepEqual(order, ["start", "confirm", "rename", "about", "connect", "settle", "await-nudge"]);
  assert.equal(ONBOARDING_STEPS.start({ firstName: "Ada" }).next, "ask-name");
  assert.equal(ONBOARDING_STEPS.rename({ chosenName: "Juno" }).rename, "Juno");
  assert.deepEqual(ONBOARDING_STEPS.about().messages.map((message) => message.kind), ["text", "text"]);
  assert.equal(ONBOARDING_STEPS.connect().messages[0].kind, "connect");
});

// Phase 3 of a new home (D-112, plan 4.6): once named, the main bot asks what the home is for while it has no other bot;
// the card waits at its own step for the answer, and can be skipped by typing.
const cardOf = (result) => result.messages.find((message) => message.kind === "choice")?.body ?? null;

test("named, the main bot asks what the home is for while it has no other bot, else goes on to how it works", () => {
  const asked = ONBOARDING_STEPS.rename({ chosenName: "Juno", offerBots: true });
  assert.deepEqual([asked.next, asked.rename, asked.messages[0].body.text], ["home-for", "Juno", "Renamed to Juno"]);
  assert.deepEqual([cardOf(asked).purpose, cardOf(asked).options, cardOf(asked).chosen], ["home-for", [DESCRIBE, SHOW_TEAMS, NO_BOTS], null]);
  const neither = ONBOARDING_STEPS.rename({ chosenName: "Juno" });
  assert.deepEqual([neither.next, cardOf(neither)], ["about", null]);
  assert.equal(ONBOARDING_STEPS["team-offer"], undefined, "the old modes' steps are gone");
  assert.equal(ONBOARDING_STEPS["home-default"], undefined);
});

// Every home has its everyone chat from its first welcome (D-294), so the welcome no longer asks whether anyone else
// will use the home.
test("a starter app's own bot is marked as such, so a new home's setup still counts it as new; any other bot isn't", () => {
  const row = (fields) => ({ id: 1, name: "A bot", color: "#FD690F", is_main: false, ...fields });
  assert.deepEqual(
    [toBot(row({ library_template: "planner" })).starter, toBot(row({ library_template: "general" })).starter, toBot(row({})).starter],
    [true, false, false]
  );
});

test("the welcome asks nothing about the home's people: its question and its steps are gone", () => {
  assert.deepEqual([ONBOARDING_STEPS["people-offer"], ONBOARDING_STEPS["home-people"]], [undefined, undefined]);
  const steps = [
    ONBOARDING_STEPS.start({ firstName: "Ada", returning: true, offerBots: true, askPeople: true }),
    ONBOARDING_STEPS.rename({ chosenName: "Juno", askPeople: true }),
    ONBOARDING_STEPS["tone-set"]({ chosenTone: "Neutral", askPeople: true })
  ];
  assert.deepEqual(steps.map((step) => [step.next, cardOf(step)?.purpose ?? null]), [["home-for", "home-for"], ["about", null], ["about", null]]);
});

test("sidebar previews are plain text", async () => {
  assert.equal(previewOf({ kind: "text", body: { text: "**Bold** see [docs](https://x.y) and `code`" } }), "Bold see docs and code");
  assert.equal(previewOf({ kind: "connect", body: { app: "Gmail" } }), "Connect Gmail");
});

test("bracketed bookkeeping lines never reach the person", async () => {
  assert.equal(stripNotes("The page is open.\n(I handed you my screen to: sign in.)"), "The page is open.");
  assert.equal(stripNotes("Pick one (or both) of these."), "Pick one (or both) of these.");
  assert.equal(stripNotes("(Mercbot's record of a tool that ran: Starred: an email.)(Mercbot's record of a tool that ran: Marked as read: an email.)\n\nBoth undone."), "Both undone.", "copied records go, several on a line too");
});

test("a paragraph that says again what a later one says is spotted, but an answer after a status line isn't", async () => {
  assert.equal(sameGist(
    "GitHub isn't signed in, it's waiting for sign-in, so I can't see your activity. If you connect it, I'll pull together the week's activity and flag reviews.",
    "I can't see anything yet because GitHub isn't signed in, it's waiting for sign-in. Connect it and I'll pull this week's activity and flag anything."
  ), true);
  assert.equal(sameGist("I'll check your calendar for Tuesday now.", "Tuesday 3 Nov is clear on both calendars; I changed nothing."), false);
});
