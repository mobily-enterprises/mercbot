import { describe, expect, it } from "vitest";
import { elements, rendered } from "./ssrRendered.js";

// The account menu's Spending box (D-73), drawn with the app's Vuetify: the menu's words for the month, in the same
// order on a computer and on a phone, and its items 48px touch targets on a phone.
const { default: MercbotSpendingBox } = await import("../../src/components/mercbot/MercbotSpendingBox.vue");
const spending = { figure: "$2.50", month: "December", note: "Everyone in this home", attention: false, items: ["See spending"] };
const itemHeights = (html) => elements(html, /class="v-list-item /u).map((item) => item.style);

describe("the account menu's Spending box", () => {
  it("shows the month and its figure, whose spending it is and See spending, on a phone as on a computer", async () => {
    const texts = [(await rendered(MercbotSpendingBox, { spending, phone: true })).text, (await rendered(MercbotSpendingBox, { spending })).text];
    expect(texts).toEqual(["December $2.50 Everyone in this home See spending", "December $2.50 Everyone in this home See spending"]);
  });

  it("makes each item a 48px touch target on a phone, and 32px on a computer", async () => {
    const both = { ...spending, items: ["Top up", "See spending"] };
    const heights = [itemHeights((await rendered(MercbotSpendingBox, { spending: both, phone: true })).html), itemHeights((await rendered(MercbotSpendingBox, { spending: both })).html)];
    expect(heights).toEqual([["min-height:48px;", "min-height:48px;"], ["min-height:32px;", "min-height:32px;"]]);
  });

  it("shows a copy's note in error when it needs attention", async () => {
    const { html } = await rendered(MercbotSpendingBox, { spending: { ...spending, note: "$0.40 available", attention: true } });
    expect(elements(html, /class="mb-spending__note/u).map((note) => note.class.split(" ").sort())).toEqual([["mb-spending__note", "mb-spending__note--attention"]]);
  });
});
