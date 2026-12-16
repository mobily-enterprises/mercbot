import { describe, expect, it } from "vitest";
import { createScreenRuntime } from "../../src/components/apps/appRuntime.js";

// A list's page, sort or search (browse) and a calendar's days (showDays) are read quietly: what's shown stays until the
// answer arrives. A read that fails says so and leaves the list as it was, so the pager never names page 2 over page 1's
// records and a calendar never shows a month it couldn't read as an empty one.
const deals = { id: "t_deals", key: "deals", fields: [{ key: "title", type: "text" }, { key: "due", type: "date" }] };

/** A live screen whose query route answers its first `good` reads and fails every later one. */
function screenOf(screen, good = 1) {
  const seen = { reads: 0, errors: [] };
  const runtime = createScreenRuntime({
    slug: "plans", version: "live", tables: [deals], screen, screenKey: "main", params: {},
    onEffects: () => {},
    onError: (error) => seen.errors.push(error.message),
    api: {
      query: async () => {
        seen.reads += 1;
        if (seen.reads > good) throw Object.assign(new Error("The connection dropped."), { status: 503 });
        return { records: [{ id: "1", title: "First", due: "2026-12-10" }], page: { size: 25, number: 1, pages: 1 }, total: 60 };
      }
    }
  });
  return { runtime, seen };
}

describe("a quiet read a list or calendar started that fails", () => {
  it("says the failure and puts the list's page, sort and search back when its next page couldn't be read", async () => {
    const { runtime, seen } = screenOf({ data: { all: { from: "deals" } }, content: [] });
    await runtime.loadAll();
    await runtime.browse("all", { page: 2 });
    const { page, sort, search } = runtime.lists.all;
    expect([seen.errors, { page, sort, search }, runtime.data.all.map((record) => record.title)])
      .toEqual([["The connection dropped."], { page: 1, sort: "", search: "" }, ["First"]]);
  });

  it("says the failure and reads the days again when a calendar's other days couldn't be read", async () => {
    const calendar = { type: "calendar", rows: "=data.dated", date: "due", title: "=row.title" };
    const { runtime, seen } = screenOf({ data: { dated: { from: "deals" } }, content: [calendar] }, 1);
    await runtime.loadAll();
    await runtime.showDays("dated", { date: "due" }, "2099-01-26", "2099-03-01");
    const again = runtime.showDays("dated", { date: "due" }, "2099-01-26", "2099-03-01");
    await again;
    expect([seen.errors, again === null, seen.reads]).toEqual([["The connection dropped.", "The connection dropped."], false, 3]);
  });
});
