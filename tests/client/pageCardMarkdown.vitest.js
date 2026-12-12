import { describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";

// A page's card in the chat (MercbotPageCard.vue, D-74): an HTML page shows a live look at its top; an old Markdown page
// shows its summary instead, else its title. The live look is a stand-in that marks where it is.
vi.mock("../../src/components/mercbot/MercbotPageFrame.vue", async () => {
  const { h } = await import("vue");
  return { default: { render: () => h("iframe", { "data-page-frame": "" }) } };
});
const { default: MercbotPageCard } = await import("../../src/components/mercbot/MercbotPageCard.vue");

/** The card for `page`: [what its preview says, whether it shows the live look]. */
async function card(page) {
  const { html } = await rendered(MercbotPageCard, { botId: "2", chatId: "9", page });
  return [wordsIn(html, /class="mb-page-card__summary"/u), html.includes("data-page-frame")];
}

describe("a page's card", () => {
  it("shows an old Markdown page's summary in place of a live look", async () => {
    expect(await card({ path: "/files/bot/Pages/plan.md", title: "Plan", summary: "Monday: pasta." })).toEqual([["Monday: pasta."], false]);
  });

  it("shows an old Markdown page's title when it has no summary", async () => {
    expect(await card({ path: "/files/bot/Pages/plan.md", title: "Plan" })).toEqual([["Plan"], false]);
  });

  it("shows an HTML page's live look, not its summary", async () => {
    expect(await card({ path: "/files/bot/Pages/plan.html", title: "Plan", summary: "Monday: pasta." })).toEqual([[], true]);
  });
});
