import { describe, expect, it } from "vitest";
import { withNamedFormulas } from "@local/apps/shared";
import { createScreenRuntime } from "../../src/components/apps/appRuntime.js";
import shopping from "../../packages/apps/templates/shopping_list.json";
import publishing from "../../packages/apps/templates/content_calendar.json";

// What a screen asks the server for as it opens (the speed pass): a list picked from another query's script (`{ of,
// pick }`) is read with that query, so a screen showing several lists of one script runs it once; a single record whose
// id is empty (a dialog's, before a tap) is asked for by nobody; a totals query's groups reach the screen's formulas as
// groups. The server is a stand-in that notes each query it's asked for and answers as the runtime does.

/** A stand-in server: the queries asked for, by name, and an answer for each from `answers` (by name) or an empty list. */
function server(answers = {}) {
  const asked = [];
  return {
    asked,
    api: {
      query: async (_slug, ask) => {
        asked.push(ask.query);
        const answer = answers[ask.query];
        if (answer instanceof Error) throw answer;
        return answer ?? { records: [], total: 0, page: { size: 100, pages: 1 } };
      }
    }
  };
}

const runtimeOf = (screen, api, extra = {}) => createScreenRuntime({
  slug: "app", version: "live", tables: [], screen, screenKey: "screen", params: {}, onEffects: () => {}, onError: () => {}, api, ...extra
});

const KITCHEN = {
  things: [{ id: "1", item: "Milk", state: "Open", used: 0.4, left: 3, life: "3 days left", detail: "opened 2d ago" }],
  first: [{ id: "1", item: "Milk", state: "Open", used: 0.4, left: 3, life: "3 days left", detail: "opened 2d ago" }],
  more: []
};

describe("a screen's reads as it opens", () => {
  it("Kitchen runs its kitchen script once for its three lists, beside Binned and Used up lately's own reads", async () => {
    const { asked, api } = server({ kitchen: { record: KITCHEN } });
    const runtime = runtimeOf(shopping.definition.screens.kitchen, api);
    await runtime.loadAll();
    expect(asked.toSorted()).toEqual(["binned", "kitchen", "used"]);
    expect([runtime.data.things, runtime.data.first, runtime.data.more]).toEqual([KITCHEN.things, KITCHEN.first, []]);
    expect([...runtime.loading]).toEqual([]);
  });

  it("the shopping list runs to_buy once and asks for no picked thing before one is picked", async () => {
    const low = [{ item: "Coffee", amount: 1, unit: "bag", why: "Running low", when: "Runs out tomorrow", dueOn: "2026-12-04", lastsDays: 10 }];
    const { asked, api } = server({ buy: { record: { low, more: [{ text: "More is running low than this." }] } } });
    const runtime = runtimeOf(shopping.definition.screens.list, api);
    await runtime.loadAll();
    // Use first (due), the shop chips and Which shop?'s words (went, D-308) are the List's own reads too.
    expect(asked.toSorted()).toEqual(["buy", "due", "got", "known", "old", "shops", "wants", "went"]);
    expect([runtime.data.low, runtime.data.more, runtime.data.picked]).toEqual([low, [{ text: "More is running low than this." }], null]);
  });

  it("a picked thing is asked for once a tap picks it", async () => {
    const { asked, api } = server({ picked: { record: { id: "5", name: "Milk" } } });
    const runtime = runtimeOf(shopping.definition.screens.list, api);
    runtime.state.picked = "5";
    await runtime.load("picked");
    expect(asked).toEqual(["picked"]);
    expect(runtime.data.picked).toEqual({ id: "5", name: "Milk" });
  });

  it("a list picked from a script's answer that failed says it couldn't load", async () => {
    const { asked, api } = server({ kitchen: Object.assign(new Error("down"), { status: 500 }) });
    const runtime = runtimeOf(shopping.definition.screens.kitchen, api);
    await runtime.loadAll();
    expect(asked.toSorted()).toEqual(["binned", "kitchen", "used"]);
    expect([runtime.attention.things, runtime.attention.first, runtime.data.things, runtime.data.first]).toEqual(["failed", "failed", [], []]);
  });

  it("the Publishing desk's queue counts what didn't go out with one group, and says how many", async () => {
    const screen = publishing.definition.screens.queue;
    const { asked, api } = server({ failed: { totals: [{ key: "Failed", count: 130 }] } });
    const functions = withNamedFormulas(publishing.definition.formulas, null);
    const runtime = runtimeOf(screen, api, { functions });
    await runtime.loadAll();
    const notice = screen.content.find((node) => node.type === "notice");
    expect(asked.toSorted()).toEqual(["channels", "failed"]);
    expect([runtime.evaluate(notice.showIf), runtime.evaluate(notice.text)]).toEqual([true, "130 posts didn't go out: open each to see what went wrong."]);
  });
});
