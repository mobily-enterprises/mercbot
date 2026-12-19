import { describe, expect, it } from "vitest";
import MercbotTodoCard from "../../src/components/mercbot/MercbotTodoCard.vue";
import { rendered } from "./ssrRendered.js";

// A bot's to-do list (D-48): while it works, every item with how many are done; once all are, one folded line.
const card = async (items, more = {}) => (await rendered(MercbotTodoCard, { message: { id: "5", kind: "todos", body: { items, ...more } } })).html;
const texts = (html) => [...html.matchAll(/class="mb-todos__text"[^>]*>([^<]*)</gu)].map((match) => match[1]);

describe("a to-do card", () => {
  it("lists every item with how many are done while the bot works", async () => {
    const html = await card([{ text: "Find flights", status: "done" }, { text: "Book hotel", status: "doing" }, { text: "Rent car", status: "todo" }]);
    expect(/class="mb-todos__count"[^>]*>([^<]*)</u.exec(html)?.[1]).toBe("1 of 3 done");
    expect(texts(html)).toEqual(["Find flights", "Book hotel", "Rent car"]);
  });

  it("folds to one line once every item is done", async () => {
    const html = await card([{ text: "Find flights", status: "done" }, { text: "Book hotel", status: "done" }]);
    expect(/class="mb-todos__title"[^>]*>([^<]*)</u.exec(html)?.[1]).toBe("Done: 2 of 2");
    expect(html).toContain('aria-expanded="false"');
    expect(texts(html)).toEqual([]);
  });

  it("says Stopped once its person's Stop dropped the job, its unfinished items struck through", async () => {
    const html = await card([{ text: "Find flights", status: "done" }, { text: "Book hotel", status: "doing" }, { text: "Rent car", status: "todo" }], { stopped: true });
    expect(/class="mb-todos__title"[^>]*>([^<]*)</u.exec(html)?.[1]).toBe("Stopped");
    expect([...html.matchAll(/class="mb-todos__item--(\w+) mb-todos__item"/gu)].map((match) => match[1])).toEqual(["done", "dropped", "dropped"]);
    expect(texts(html)).toEqual(["Find flights", "Book hotel", "Rent car"]);
  });
});
