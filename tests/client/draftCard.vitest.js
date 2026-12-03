import { describe, expect, it } from "vitest";
import { bareMount } from "./bareMount.js";

// A draft the bot wrote for the person to send (the chat's draft card): Send or Discard is sent once however often it's
// pressed, until the answer comes; one that didn't go through leaves the card ready to try again.
const { default: MercbotDraftCard } = await import("../../src/components/mercbot/MercbotDraftCard.vue");

const DRAFT = { id: "41", kind: "draft", body: { status: "pending", to: "ben@example.com", via: "Email", text: "See you at six." } };

describe("a draft's Send and Discard", () => {
  it("sends Discard once when it's pressed again before the answer comes, and lets it be pressed again once it failed", () => {
    const settled = [];
    const card = bareMount(MercbotDraftCard, { message: DRAFT, onSettle: (answer, onFail) => settled.push({ answer, onFail }) });
    card.setup.discard();
    card.setup.discard();
    card.setup.send();
    expect(settled.map(({ answer }) => answer.action)).toEqual(["discard"]);
    settled[0].onFail();
    card.setup.discard();
    expect(settled.map(({ answer }) => answer.action)).toEqual(["discard", "discard"]);
    card.unmount();
  });
});
