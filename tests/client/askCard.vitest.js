import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A card for what refused work needs (D-281): only the person it's for can do it, through the page's extension hook
// (extensions.js answerAsk), after which the card is answered as any card is and the bot tries again; everyone else
// reads who can.
const extensions = vi.hoisted(() => ({ answerAsk: null }));
vi.mock("../../src/components/mercbot/extensions.js", () => ({ default: extensions }));
const { default: MercbotAskCard } = await import("../../src/components/mercbot/MercbotAskCard.vue");

const BEN = "12";
const CARD = {
  id: "41",
  kind: "choice",
  body: {
    purpose: "ask", question: "Agree to how Mercbot uses AI", subline: "Read how Mercbot uses AI for you, then agree.",
    options: ["Review and agree"], multi: false, chosen: null, ask: { code: "ai_terms" }, for: { id: BEN, name: "Ben" }
  }
};

afterEach(() => {
  extensions.answerAsk = null;
});

describe("an ask card", () => {
  it("offers its action to the person it's for", () => {
    const card = bareMount(MercbotAskCard, { message: CARD, me: BEN });
    expect([card.setup.canAnswer, card.setup.onlyWho]).toEqual([true, ""]);
    card.unmount();
  });

  it("tells everyone else who can do it, with no action", () => {
    const card = bareMount(MercbotAskCard, { message: CARD, me: "11" });
    expect([card.setup.canAnswer, card.setup.onlyWho]).toEqual([false, "Only Ben can do this."]);
    card.unmount();
  });

  it("hands its code to the page's answerAsk, and answers the card once that's done", async () => {
    const order = [];
    let finish = () => {};
    extensions.answerAsk = vi.fn((asked) => new Promise((resolve) => {
      order.push(["answerAsk", asked]);
      finish = resolve;
    }));
    const card = bareMount(MercbotAskCard, { message: CARD, me: BEN, onAnswer: (answer) => order.push(["answer", answer]) });
    const acting = card.setup.act();
    card.setup.act();
    expect(order).toEqual([["answerAsk", { code: "ai_terms" }]]);
    finish();
    await acting;
    expect(order).toEqual([["answerAsk", { code: "ai_terms" }], ["answer", { message: CARD, selected: ["Review and agree"] }]]);
    card.unmount();
  });

  it("is answered at once on a page whose extensions have no answerAsk", async () => {
    const answered = [];
    const card = bareMount(MercbotAskCard, { message: CARD, me: BEN, onAnswer: (answer) => answered.push(answer) });
    await card.setup.act();
    expect(answered).toEqual([{ message: CARD, selected: ["Review and agree"] }]);
    card.unmount();
  });

  it("stays open, saying so, when answerAsk fails", async () => {
    const answered = [];
    extensions.answerAsk = async () => {
      throw new Error("The dialog was closed.");
    };
    const card = bareMount(MercbotAskCard, { message: CARD, me: BEN, onAnswer: (answer) => answered.push(answer) });
    await card.setup.act();
    expect([answered, card.setup.failed, card.setup.busy]).toEqual([[], "That didn't go through. Try again.", false]);
    card.unmount();
  });

  it("says it's done once answered, to everyone", () => {
    const done = { ...CARD, body: { ...CARD.body, chosen: "Review and agree" } };
    const card = bareMount(MercbotAskCard, { message: done, me: "11" });
    expect([card.setup.done, card.setup.canAnswer, card.setup.onlyWho]).toEqual([true, false, ""]);
    card.unmount();
  });
});
