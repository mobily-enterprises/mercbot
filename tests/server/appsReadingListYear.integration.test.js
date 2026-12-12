import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// Reading list's Your year: the books finished each month over the last 365 days, and the pages read since the first of
// the month eleven months ago, of finished books only, read on 8 June 2026 at noon.

test("Your year counts the books finished in the last 365 days by month, and the pages read in the last twelve months", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  const { gate, ctx, query } = await freshTemplateApp(context, "reading_list", "reading-year");
  const book = (title, status, finished, pages) => gate.create(ctx, "books", { title, status, finished, pages });
  await book("Dune", "Finished", "2026-06-01", 300);
  await book("Emma", "Finished", "2026-05-15", 200);
  // 365 days ago: in the months' chart, before the pages' twelve months (from 1 July 2025).
  await book("Ulysses", "Finished", "2025-06-08", 100);
  await book("Moby-Dick", "Finished", "2025-06-07", 400);
  await book("Middlemarch", "Gave up", "2026-06-02", 800);
  const months = (await query("year", "byMonth")).totals;
  assert.deepEqual(months.map((group) => [group.key, group.count]), [["2025-06-01", 1], ["2026-05-01", 1], ["2026-06-01", 1]]);
  const pages = (await query("year", "pages")).totals;
  assert.deepEqual(pages.map((group) => [group.key, group.total]), [["Finished", 500]]);
});
