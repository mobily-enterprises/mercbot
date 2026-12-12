import { describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A Discussion card (D-115) once it ended says how, in its own sentence per way, with what it cost; and the bots that
// passed. Before it starts, its person picks 1, 2 or 3 rounds and Starts it with them, or Cancels it; anyone else reads
// whom it waits for. The discussion route is a stand-in noting each press; v-pending is a browser's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const pressed = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { discussion: async (...args) => { pressed.push(args); return { message: null }; } }
}));
const { default: MercbotDiscussionCard } = await import("../../src/components/mercbot/MercbotDiscussionCard.vue");
const { nanoMoney } = await import("../../src/components/mercbot/accountApi.js");
// What the card cost, as this machine's locale writes money.
const spent = nanoMoney(2000000);

const chat = { id: "40", madeBy: "1", bots: [{ botId: "7", name: "Ada" }, { botId: "9", name: "Bo" }] };
/** A card of Kim's (user 2), as the server keeps it, with `more` over it. */
const card = (more) => ({
  id: "88",
  kind: "discussion",
  body: {
    question: "Tiles or wood?", status: "ended", for: { id: "2", name: "Kim" }, bots: [{ id: "7", name: "Ada" }, { id: "9", name: "Bo" }],
    rounds: 2, round: 2, spentNano: 2000000, passed: [], ...more
  }
});
/** The card's lines, as `me` reads them. */
const lines = async (message, me = "2") => wordsIn((await rendered(MercbotDiscussionCard, { message, chat, me })).html, /^<p class="mb-discussion__line"/u);

describe("a discussion that ended", () => {
  it.each([
    ["passed", {}, "Ended: no bot had anything new to add."],
    ["wrapped", { wrappedBy: "9" }, "Bo wrapped it up."],
    ["stopped", { stoppedBy: { id: "1", name: "Anna" } }, "Anna stopped it."],
    ["stopped", {}, "It was stopped."],
    ["cancelled", {}, "Cancelled before it started."],
    ["cap", {}, "It stopped at its cost limit."],
    ["paused", {}, "It stopped: this home is paused."],
    ["failed", {}, "It stopped: a bot's turn didn't work."],
    ["an unknown way", {}, "Ended."]
  ])("ended as %s %o says so: %s", async (ended, more, sentence) => {
    expect(await lines(card({ ended, ...more }))).toEqual([`${sentence} It cost ${spent}.`]);
  });

  it("names the bots that passed", async () => {
    expect(await lines(card({ ended: "passed", passed: ["7", "9"] }))).toEqual([`Ended: no bot had anything new to add. It cost ${spent}.`, "Passed: Ada, Bo"]);
  });
});

describe("a discussion before it starts", () => {
  const PROPOSED = card({
    status: "proposed", round: 0, spentNano: 0,
    choices: [{ rounds: 1, upToNano: 1000000 }, { rounds: 2, upToNano: 2000000 }, { rounds: 3, upToNano: 3000000 }]
  });

  it("offers its person 1, 2 or 3 rounds, with what the rounds chosen may cost", async () => {
    const { html } = await rendered(MercbotDiscussionCard, { message: PROPOSED, chat, me: "2" }, (shown) => { shown.rounds = 3; });
    const rounds = [...html.matchAll(/<button[^>]*role="radio"[^>]*aria-checked="(true|false)"[^>]*>([\s\S]*?)<\/button>/gu)].map(([, checked, words]) => [words.trim(), checked]);
    expect([rounds, wordsIn(html, /^<p class="mb-discussion__line"/u)]).toEqual([
      [["1 round", "false"], ["2 rounds", "false"], ["3 rounds", "true"]],
      [`Up to about ${nanoMoney(3000000)}, as your work in this home.`]
    ]);
  });

  it("starts with the rounds its person chose", async () => {
    pressed.length = 0;
    const { drawn } = await renderedWithPresses(MercbotDiscussionCard, { message: PROPOSED, chat, me: "2" }, { drive: (shown) => { shown.rounds = 3; } });
    await pressOf(drawn, "MercbotPill", "Start")();
    expect(pressed).toEqual([["40", "88", "start", { rounds: 3 }]]);
  });

  it("is cancelled by its person's Cancel", async () => {
    pressed.length = 0;
    const { drawn } = await renderedWithPresses(MercbotDiscussionCard, { message: PROPOSED, chat, me: "2" });
    await pressOf(drawn, "MercbotPill", "Cancel")();
    expect(pressed).toEqual([["40", "88", "cancel", {}]]);
  });

  it("tells anyone else whom it waits for, with no rounds or buttons", async () => {
    const { html } = await rendered(MercbotDiscussionCard, { message: PROPOSED, chat, me: "5" });
    expect([wordsIn(html, /^<p class="mb-discussion__line"/u), html.includes("role=\"radio\""), html.includes("mb-set-pill")]).toEqual([
      [`Up to about ${nanoMoney(2000000)}, as your work in this home.`, "Waiting for Kim to start it."], false, false
    ]);
  });
});
