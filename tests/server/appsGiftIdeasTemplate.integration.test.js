import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Gift ideas, with Wish list merged in: an app made from the old template (a board and a table of gifts) takes the new
// version with Has updates and keeps every gift exactly as it was, each in its place: what's not yet given by when, what's
// given apart; and it gains the home's wishes (the shared list items whose kind is wishes), ticked off once given.
const BEFORE = await templateBefore("giftIdeasTemplateBefore.json");

test("an app on the old Gift ideas takes the new one, keeps every gift, and gains the home's wishes", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "gift_ideas", slug: "gifts-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const rose = await gate.create(ctx, "contacts", { name: "Rose" });
  await gate.create(ctx, "gifts", { idea: "Scarf", for_whom: rose.id, occasion: "Birthday", when: day(40), status: "Idea" });
  await gate.create(ctx, "gifts", { idea: "Book", for_whom: rose.id, occasion: "Christmas", when: day(5), status: "Bought", price: 1500 });
  await gate.create(ctx, "gifts", { idea: "Flowers", for_whom: rose.id, occasion: "Thank you", when: day(-20), status: "Given", price: 2500 });
  const before = (await gate.read(ctx, "gifts")).records;

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual((await gate.read(ctx, "gifts")).records, before, "every gift exactly as it was");
  const shown = async (screen, query) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query })).records.map((row) => row.idea ?? row.title);
  assert.deepEqual(await shown("gifts", "gifts_shown"), ["Book", "Scarf"]);
  assert.deepEqual(await shown("gifts", "gifts_shown_2"), ["Flowers"]);
  await gate.create(ctx, "list_items", { kind: "wishes", done: false, title: "Kite" });
  await gate.create(ctx, "list_items", { kind: "shopping", done: false, title: "Milk" });
  await gate.create(ctx, "list_items", { kind: "wishes", done: true, title: "Puzzle" });
  assert.deepEqual(await shown("wishes", "list_items_shown"), ["Kite"]);
  assert.deepEqual(await shown("wishes", "list_items_shown_2"), ["Puzzle"]);
});
