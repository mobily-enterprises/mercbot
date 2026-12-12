import { describe, expect, it } from "vitest";
import { createScreenRuntime } from "../../src/components/apps/appRuntime.js";
import { returns, screenMemory } from "../../src/components/apps/screenReturns.js";
import shopping from "../../packages/apps/templates/shopping_list.json";

// A screen comes back as the person left it (D-292): Back, Forward or Up give a screen the values it was left with, and
// its data is read again with them, never shown from before. The server is a stand-in that notes the values each query
// was asked with and answers what the records are now.

const RUN = shopping.definition.screens.run;

/** A stand-in server: each query asked for with the screen values it was asked with, and its answer from `answers`. */
function server(answers = {}) {
  const asked = [];
  return {
    asked,
    api: {
      query: async (_slug, ask) => {
        asked.push({ query: ask.query, state: ask.state });
        return answers[ask.query] ?? { records: [], total: 0, page: { size: 100, pages: 1 } };
      }
    }
  };
}

const runtimeOf = (screen, api, values) => createScreenRuntime({
  slug: "app", version: "live", tables: [], screen, screenKey: "run", params: {}, onEffects: () => {}, onError: () => {}, api, values
});

describe("a screen the person returns to", () => {
  it("Shop run comes back with the shops picked, and reads its run again with them", async () => {
    const now = [{ shop: "Aldi", item: "Granola" }];
    const { asked, api } = server({ run: { record: now } });
    const runtime = runtimeOf(RUN, api, { chosen: "9321,9322" });
    await runtime.loadAll();
    expect(runtime.state.chosen).toBe("9321,9322");
    expect(asked.find((ask) => ask.query === "run").state).toEqual({ chosen: "9321,9322" });
    expect(runtime.data.run).toEqual(now);
  });

  it("starts afresh with a value no longer of its type, and leaves out one the screen no longer has", async () => {
    const { api } = server();
    const runtime = runtimeOf(RUN, api, { chosen: 7, gone: "x" });
    expect({ ...runtime.state }).toEqual({ chosen: "" });
  });

  it("keeps a screen's values by its params, and gives them back once", () => {
    const memory = screenMemory();
    memory.leave("shop", { id: "1" }, { place: "Aisle 4" });
    memory.leave("shop", { id: "2" }, { place: "Aisle 8" });
    expect(memory.returnTo("shop", { id: "2" })).toEqual({ place: "Aisle 8" });
    expect(memory.returnTo("shop", { id: "2" })).toBe(null);
    expect(memory.returnTo("shop", { id: "1" })).toEqual({ place: "Aisle 4" });
  });

  it("is a step through history or the shell's Up, never a screen a button or the navigation opens", () => {
    expect(returns({ popped: true, historyState: {} })).toBe(true);
    expect(returns({ popped: false, historyState: { restoreScroll: { left: 0, top: 120 } } })).toBe(true);
    expect(returns({ popped: false, historyState: { back: "/w/home/apps/shop/run" } })).toBe(false);
    expect(returns({ popped: false, historyState: null })).toBe(false);
  });
});
