import { describe, expect, it } from "vitest";
import MercbotTodoCard from "../../src/components/mercbot/MercbotTodoCard.vue";
import { elements, rendered } from "./ssrRendered.js";

// A bot's to-do list (D-48): a finished list, folded to one line, opens again on a press of that line, and each item's
// mark is named for a screen reader by where the item stands. Rendered as the server renders a page; the press is the
// fold's own state, as its button sets it.
const card = (items, drive) => rendered(MercbotTodoCard, { message: { id: "5", kind: "todos", body: { items } } }, drive);
const texts = (html) => [...html.matchAll(/class="mb-todos__text"[^>]*>([^<]*)</gu)].map((match) => match[1]);
const DONE = [{ text: "Find flights", status: "done" }, { text: "Book hotel", status: "done" }];

describe("a finished to-do list", () => {
  it("opens again, listing its items, when its folded line is pressed", async () => {
    const { html } = await card(DONE, (setup) => { setup.opened = !setup.opened; });
    expect(elements(html, /class="mb-todos__head mb-todos__head--fold"/u)[0]["aria-expanded"]).toBe("true");
    expect(texts(html)).toEqual(["Find flights", "Book hotel"]);
  });

  it("folds again when its line is pressed a second time", async () => {
    const { html } = await card(DONE, (setup) => { setup.opened = !setup.opened; setup.opened = !setup.opened; });
    expect(elements(html, /class="mb-todos__head mb-todos__head--fold"/u)[0]["aria-expanded"]).toBe("false");
    expect(texts(html)).toEqual([]);
  });
});

describe("a to-do list's marks", () => {
  it("name each item To do, Doing now or Done", async () => {
    const { html } = await card([{ text: "Find flights", status: "done" }, { text: "Book hotel", status: "doing" }, { text: "Rent car", status: "todo" }]);
    expect(elements(html, /mb-todos__mark/u).map((mark) => mark["aria-label"])).toEqual(["Done", "Doing now", "To do"]);
  });
});
