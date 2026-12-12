import { describe, expect, it, vi } from "vitest";
import { attributes, rendered } from "./ssrRendered.js";

// A page's card in the chat (MercbotPageCard.vue, D-74) is a group a screen reader names by the page, "Page: <title>",
// a deleted page's card too, so a person finds the card among the chat's messages as they find the page once it's open.
// The live look is a stand-in.
vi.mock("../../src/components/mercbot/MercbotPageFrame.vue", async () => {
  const { h } = await import("vue");
  return { default: { render: () => h("iframe", { "data-page-frame": "" }) } };
});
const { default: MercbotPageCard } = await import("../../src/components/mercbot/MercbotPageCard.vue");

/** The card's own element: its role and its name. */
async function cardFor(page) {
  const { html } = await rendered(MercbotPageCard, { botId: "2", chatId: "9", page });
  const card = attributes(/^<div[^>]*>/u.exec(html)?.[0] || "");
  return { role: card.role, name: card["aria-label"] };
}

describe("a page's card", () => {
  it("is a group named by its page", async () => {
    expect(await cardFor({ path: "/files/bot/Pages/plan.html", title: "Plan" })).toEqual({ role: "group", name: "Page: Plan" });
  });

  it("is a group named by its page once the page is deleted", async () => {
    expect(await cardFor({ path: "/files/bot/Pages/plan.html", title: "Plan", removed: true })).toEqual({ role: "group", name: "Page: Plan" });
  });
});
