import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { createScreenRuntime, emptyOf } from "../../src/components/apps/appRuntime.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import AppChips from "../../src/components/apps/AppChips.vue";
import { rendered } from "./ssrRendered.js";

// A screen's read the server refused (D-220): the part it feeds says why in the server's own words, as every Apps screen
// says a refusal, never a first use's "Nothing here yet." or a sentence of its own. Totals over too many records are the
// one a person meets most: runtime.js tells them "These totals cover too many records to work out here: ask the Builder
// to narrow them down." A failure that isn't a refusal (a 5xx, the connection) keeps the screen's own sentence, and a
// private table its own. The app routes are stand-ins answering as the server does.
const TOO_MANY = "These totals cover too many records to work out here: ask the Builder to narrow them down.";
const deals = { id: "t_deals", key: "deals", fields: [{ key: "stage", type: "text", options: {} }] };
const screen = {
  data: {
    byStage: { from: "deals", groupBy: "stage" },
    broken: { from: "deals" },
    hidden: { from: "deals" }
  },
  content: []
};

/** A live screen whose queries the stand-in server answers: totals refused, a list failing, a private table. */
function refusedScreen() {
  const answers = {
    byStage: () => { throw Object.assign(new Error(TOO_MANY), { status: 400, code: "apps_period_too_long" }); },
    broken: () => { throw Object.assign(new Error("Proxy error"), { status: 502 }); },
    hidden: () => { throw Object.assign(new Error("This table is private."), { status: 403 }); }
  };
  return createScreenRuntime({
    slug: "sales", version: "live", tables: [deals], screen, screenKey: "main", params: {}, onEffects: () => {}, onError: () => {},
    api: { query: async (_slug, { query }) => answers[query]() }
  });
}

describe("a screen's read the server refused", () => {
  it("is said in the server's own words by the part it feeds", async () => {
    const runtime = refusedScreen();
    await runtime.loadAll();
    expect(emptyOf(runtime, "byStage")).toEqual({ icon: "$warning", text: TOO_MANY });
  });

  it("that failed on the server's side keeps the screen's own sentence, and a private table its own", async () => {
    const runtime = refusedScreen();
    await runtime.loadAll();
    expect(emptyOf(runtime, "broken")).toEqual({ icon: "$warning", text: "This list couldn't load. Try again in a moment." });
    expect(emptyOf(runtime, "hidden")).toEqual({ icon: "$lock", text: "This list isn't available to you: its table is private." });
  });
});

/** A screen's runtime as the parts read it, its query `all` with no rows, for the reason `attention` and `refusals` give. */
function partRuntime({ attention = {}, refusals = {} } = {}) {
  return reactive({
    data: { all: [] },
    loading: new Set(),
    attention,
    refusals,
    grandTotals: {},
    lists: {},
    dialogs: {},
    state: {},
    screen: { data: { all: { from: "deals", groupBy: "stage" } }, content: [] },
    busy: { value: false },
    run: vi.fn(),
    clearFilters: vi.fn(),
    filtering: () => [],
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => deals,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: deals }),
    evaluate: (setting) => setting
  });
}
const words = async (component, node, runtime) => (await rendered(component, { node, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: runtime } })).text;

describe("a totals or chart part with no groups", () => {
  const totals = { type: "totals", label: "Deals by stage", rows: "=data.all" };
  const chart = { type: "chart", label: "Deals by stage", rows: "=data.all" };

  it("says the server's refusal, never that there's nothing to count", async () => {
    for (const node of [totals, chart]) {
      const text = await words(AppNode, node, partRuntime({ attention: { all: "failed" }, refusals: { all: TOO_MANY } }));
      expect(text).toBe(`Deals by stage ${TOO_MANY}`);
    }
  });

  it("says why its read failed or is private", async () => {
    expect(await words(AppNode, totals, partRuntime({ attention: { all: "failed" } }))).toBe("Deals by stage This list couldn't load. Try again in a moment.");
    expect(await words(AppNode, chart, partRuntime({ attention: { all: "private" } }))).toBe("Deals by stage This list isn't available to you: its table is private.");
  });

  it("says there's nothing yet when its read found none", async () => {
    expect(await words(AppNode, totals, partRuntime())).toBe("Deals by stage Nothing to count yet.");
    expect(await words(AppNode, chart, partRuntime())).toBe("Deals by stage No data yet.");
  });
});

describe("filter chips with no rows", () => {
  const chips = { type: "chips", rows: "=data.all", label: "=row.stage", selected: "=row.picked", do: [] };

  it("say why their read failed, never that there's nothing to choose from", async () => {
    expect(await words(AppChips, chips, partRuntime({ attention: { all: "failed" } }))).toBe("This list couldn't load. Try again in a moment.");
    expect(await words(AppChips, chips, partRuntime({ attention: { all: "failed" }, refusals: { all: TOO_MANY } }))).toBe(TOO_MANY);
  });
});
