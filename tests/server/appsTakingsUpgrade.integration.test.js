import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Daily takings' till-day-keys update fills each cash-up's Till and day, which no two cash-ups share. Where a till was
// cashed up twice on one day before it, as the old template allowed, both stay, with that value left empty; nothing is
// removed, as the update's note says.
const BEFORE = await templateBefore("takingsTemplateBefore.json");

test("the Till and day update keeps both cash-ups of a till on one day, with their Till and day left empty", async (context) => {
  const { home, ctx, takeUpdate, records } = await oldTemplateApp(context, { key: "takings", slug: "takings-twice", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "takings", { day: day(-1), till: "Main till", cash: 1000 });
  await gate.create(ctx, "takings", { day: day(-1), till: "Main till", cash: 1500 });
  await gate.create(ctx, "takings", { day: day(-1), till: "Web shop", card: 2000 });

  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const fields = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "takings").fields;
  const ids = ["till", "cash", "card", "till_day"].map((key) => fields.find((field) => field.key === key).id);
  const after = (await records(["takings"])).takings.map((record) => ids.map((id) => record[id] ?? null));
  assert.deepEqual(after.sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`)), [
    ["Main till", 1000, null, null],
    ["Main till", 1500, null, null],
    ["Web shop", null, 2000, `Web shop:${day(-1)}`]
  ]);
});
