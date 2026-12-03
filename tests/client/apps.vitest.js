import { effectScope } from "vue";
import { describe, expect, it, vi } from "vitest";
import { calculate, withNamedFormulas } from "@local/apps/shared";
import { chartData, createScreenRuntime, formulaRecord, listProblem, previewNotice, refersToRemovedField, showValue, windowedQueries } from "../../src/components/apps/appRuntime.js";
import { appScrollBehavior, followAppScreens, screenShown } from "../../src/components/apps/appScroll.js";
import { matchColumns } from "../../src/components/apps/sheets.js";
import { toYaml } from "../../src/components/apps/yaml.js";

// App screens are forgiving (D-35): missing values show "—", removed fields are skipped, links show
// their label, and formulas always get typed values.
/** The browser's locale for the work: dates are written with whatever `toLocaleDateString(undefined, ...)` gives. */
function inBritain(work) {
  const original = Date.prototype.toLocaleDateString;
  const spy = vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (_default, options) {
    return original.call(this, "en-GB", options);
  });
  try {
    return work();
  } finally {
    spy.mockRestore();
  }
}

describe("apps screen helpers", () => {
  it("shows values by field type", () => {
    expect(showValue({ type: "money" }, 123456)).toBe("1,234.56");
    expect(inBritain(() => showValue({ type: "date" }, "2021-03-03"))).toBe("3 Mar 2021");
    expect(showValue({ type: "yesno" }, false)).toBe("No");
    expect(showValue({ type: "link" }, { id: "3", label: "Carla", obsolete: true })).toBe("Carla (obsolete)");
    expect(showValue({ type: "link" }, "3")).toBe("#3");
    expect(showValue({ type: "text" }, null)).toBe("—");
    expect(showValue(undefined, "x")).toBe("x");
  });

  it("skips parts that point at a removed field", () => {
    expect(refersToRemovedField("=row.f_0123456789abcdef")).toBe(true);
    expect(refersToRemovedField("=row.name")).toBe(false);
    expect(refersToRemovedField(42)).toBe(false);
  });

  it("gives formulas typed values, links as their id", () => {
    const table = { fields: [{ key: "name", type: "text" }, { key: "amount", type: "money" }, { key: "active", type: "yesno" }, { key: "contact", type: "link" }] };
    // An empty amount is -0: 0 to arithmetic and ==, but neither before nor after anything (D-205, amended).
    expect(formulaRecord(table, { id: 7, contact: { id: "3", label: "Carla" } })).toEqual({ id: "7", name: "", amount: -0, active: false, contact: "3" });
  });

  it("shows app source as readable YAML", () => {
    expect(toYaml({ home: "list", screens: { list: { content: [{ type: "text", value: "=row.name" }] } }, flags: [] })).toBe(
      'home: list\nscreens:\n  list:\n    content:\n      - type: text\n        value: "=row.name"\nflags: []'
    );
  });
});

// A draft's preview works on practice data (D-71): it saves there, and says what the live app would have
// sent instead of sending it.
describe("a preview's notices", () => {
  it("says what practice data didn't send, and nothing when it sent nothing", () => {
    expect(previewNotice({ effects: [], practice: { changes: [{ table: "t_1", id: "4", action: "create" }], wouldSend: [], simulated: [] } })).toBe("");
    expect(previewNotice({
      effects: [],
      practice: { changes: [], wouldSend: [{ bot: "Otto", task: "Call Ana" }], simulated: [{ web: { method: "POST", url: "https://hooks.example.test/won" }, script: "win" }] }
    })).toBe("Practice data: nothing was sent. Once published, this would ask Otto and call https://hooks.example.test/won.");
  });

  it("names connected apps, a bot's batch and a picture a draft's scripts only pretended (D-136)", () => {
    const simulated = [
      { connected: { app: "gmail", action: "mail_drafts.create" }, script: "draft" },
      { ai: { bot: "Otto", items: 3 }, script: "judge" },
      { ai: { picture: "a canary" }, script: "draw" }
    ];
    expect(previewNotice({ effects: [], practice: { changes: [], wouldSend: [], simulated } }))
      .toBe("Practice data: nothing was sent. Once published, this would use gmail (mail_drafts.create) and ask Otto about 3 items and make a picture.");
  });

  it("says an app without a draft saved nothing", () => {
    expect(previewNotice({ effects: [], dryRun: true, wouldWrite: [{}, {}], wouldSend: [{ bot: "Otto" }] })).toBe("Preview: nothing was saved or sent (would save 2 changes, would ask Otto).");
    expect(previewNotice({ effects: [] })).toBe("");
  });
});

// Spreadsheet import: headings match a field's label or key, ignoring case.
describe("apps sheet columns", () => {
  it("matches headings to fields and reports the rest", () => {
    const table = {
      fields: [
        { id: "f1", key: "name", label: "Name", options: { required: true } },
        { id: "f2", key: "email", label: "Work email" },
        { id: "f3", key: "phone", label: "Phone", obsolete: true },
        { id: "f4", key: "stage", label: "Stage", options: { required: true } }
      ]
    };
    const { columns, ignored, missing } = matchColumns(table, [" name ", "WORK EMAIL", "Phone", "Notes", ""]);
    expect(columns.map((field) => field?.id ?? null)).toEqual(["f1", "f2", null, null, null]);
    expect(ignored).toEqual(["Phone", "Notes"]);
    expect(missing.map((field) => field.id)).toEqual(["f4"]);
  });

  it("never fills a calculated field: its column is worked out again (D-78)", () => {
    const table = { fields: [{ id: "f1", key: "price", label: "Price" }, { id: "f2", key: "total", label: "Total", options: { formula: "=price * 2.0" } }] };
    const { columns, ignored, calculated } = matchColumns(table, ["Price", "Total", "Notes"]);
    expect(columns.map((field) => field?.id ?? null)).toEqual(["f1", null, null]);
    expect(calculated).toEqual(["Total"]);
    expect(ignored).toEqual(["Notes"]);
  });

  it("never fills a file or picture: they go onto a record by upload only (D-130)", () => {
    const table = { fields: [{ id: "f1", key: "title", label: "Title" }, { id: "f2", key: "picture", label: "Picture", type: "image" }, { id: "f3", key: "source", label: "Source", type: "file" }] };
    const { columns, ignored, calculated } = matchColumns(table, ["Title", "Picture", "Source"]);
    expect(columns.map((field) => field?.id ?? null)).toEqual(["f1", null, null]);
    expect([calculated, ignored]).toEqual([[], ["Picture", "Source"]]);
  });
});

// Calculated fields and named formulas in the browser (D-78): a form works calculated fields out from what is typed,
// with the table as screens get it (fields by name, formulas by names), and every formula calls the app's named ones.
describe("calculated fields and named formulas in the browser", () => {
  const orders = {
    id: "t_orders",
    key: "orders",
    fields: [
      { key: "item", label: "Item", type: "text", options: {} },
      { key: "price", label: "Price", type: "money", options: {} },
      { key: "quantity", label: "Quantity", type: "number", options: {} },
      { key: "total", label: "Total", type: "money", options: { formula: "=price * quantity" } },
      { key: "big", label: "Big", type: "yesno", options: { formula: "=total > 10000.0" } }
    ]
  };

  it("works a form's calculated fields out from what is typed, and shows them by type", () => {
    const typed = calculate(orders, formulaRecord(orders, { item: "Desk", price: 25000, quantity: 2 }));
    expect([typed.total, typed.big]).toEqual([50000, true]);
    expect(showValue(orders.fields[3], typed.total)).toBe("500.00");
    // Nothing to divide by: the value can't be worked out, so it shows "—", and so does what is worked out from it.
    const perUnit = { ...orders, fields: orders.fields.map((field) => (field.key === "total" ? { ...field, options: { formula: "=price / quantity" } } : field)) };
    const failing = calculate(perUnit, formulaRecord(perUnit, { price: 100 }));
    expect([failing.total, failing.big]).toEqual([null, null]);
    expect(showValue(perUnit.fields[3], failing.total)).toBe("—");
  });

  it("lets every formula of a screen call the app's named formulas", () => {
    const functions = withNamedFormulas({ with_vat: { params: ["amount"], formula: "=amount * 1.2" }, label: { params: ["item", "cents"], formula: '=item + " " + formatMoney(with_vat(cents))' } }, null);
    const runtime = createScreenRuntime({
      slug: "orders",
      version: "live",
      tables: [orders],
      screen: { data: { all: { from: "orders" } }, content: [] },
      screenKey: "list",
      params: {},
      onEffects: () => {},
      onError: () => {},
      api: { query: async () => ({ records: [] }) },
      functions
    });
    const row = runtime.rowScope("=data.all", { id: "1", item: "Mug", price: 1250, quantity: 4, total: 5000, big: false });
    expect(runtime.evaluate("=label(row.item, row.total)", row)).toBe("Mug 60.00");
    expect(runtime.evaluate("=with_vat(row.total) > 5000.0 && !row.big", row)).toBe(true);
  });

  // A filter chip's row (D-196, D-198) is one of its totals query's groups, sent whole: its key, count and link's title.
  it("reads a totals query's rows as its groups, not as its table's records", () => {
    const runtime = createScreenRuntime({
      slug: "orders",
      version: "live",
      tables: [orders],
      screen: { data: { all: { from: "orders" }, items: { from: "orders", groupBy: "item" } }, content: [] },
      screenKey: "list",
      params: {},
      onEffects: () => {},
      onError: () => {},
      api: { query: async () => ({ records: [] }) }
    });
    const group = runtime.rowScope("=data.items", { key: "Mug", count: 3, label: "Mug" });
    expect([group.table, runtime.evaluate('=row.label + " " + string(row.count)', group)]).toEqual([null, "Mug 3"]);
    expect(runtime.rowScope("=data.all", { id: "1", item: "Mug" }).table).toBe(orders);
  });
});

// Charts: groups named by field type, money plotted in units, lines in key order, pies of at most
// eight slices.
describe("apps chart data", () => {
  it("maps totals to points", () => {
    const money = chartData({ kind: "bar", rows: [{ key: "Won", count: 2, total: 125050 }, { key: null, count: 1, total: 100 }], field: { type: "choice" }, measureField: { type: "money" }, measure: "total" });
    expect(money.points).toEqual([{ label: "Won", value: 1250.5, text: "1,250.50" }, { label: "(none)", value: 1, text: "1.00" }]);
    expect(money.format(1250.5)).toBe("1,250.50");
    const line = inBritain(() => chartData({ kind: "line", rows: [{ key: "2026-10-03", count: 1 }, { key: "2026-10-01", count: 4 }], field: { type: "date" } }));
    expect(line.points.map((point) => [point.label, point.value])).toEqual([["1 Oct 2026", 4], ["3 Oct 2026", 1]]);
    const linked = chartData({ rows: [{ key: "7", label: "Ana Ruiz", count: 3 }, { key: "9", count: 1 }], field: { type: "link" } });
    expect(linked.points.map((point) => point.label)).toEqual(["Ana Ruiz", "#9"]);
    const pie = chartData({ kind: "pie", rows: Array.from({ length: 10 }, (_, index) => ({ key: `k${index}`, count: 10 - index })), field: { type: "text" } });
    expect(pie.points.length).toBe(8);
    expect(pie.points.at(-1)).toEqual({ label: "Other", value: 6, text: "6" });
  });
});

// A view's screen stays live (D-55): tables that changed run their queries again, without skeletons.
describe("a view's running screen", () => {
  const deals = { id: "t_deals", key: "deals", fields: [{ key: "owner", type: "link", options: { target: "t_people" } }] };
  const notes = { id: "t_notes", key: "notes", fields: [] };
  const screen = {
    data: {
      deals: { from: "deals", groupBy: "owner", grandTotal: true },
      notes: { from: "notes" }
    },
    content: []
  };
  function running(answer) {
    const asked = [];
    const runtime = createScreenRuntime({
      slug: "v",
      version: "live",
      tables: [deals, notes],
      screen,
      screenKey: "main",
      params: {},
      onEffects: () => {},
      onError: () => {},
      api: { query: async (_slug, { query }) => (asked.push(query), answer(query)) }
    });
    return { asked, runtime };
  }

  it("keeps the grand total a query answers with", async () => {
    const { runtime } = running((query) => (query === "deals" ? { totals: [{ key: "a", count: 2 }], grandTotal: { count: 2 } } : { records: [] }));
    await runtime.loadAll();
    expect(runtime.grandTotals.deals).toEqual({ count: 2 });
    expect(runtime.grandTotals.notes).toBeNull();
  });

  it("keeps that a how-often query was cut at its most groups (D-164), and that another wasn't", async () => {
    const { runtime } = running((query) => (query === "deals" ? { totals: [{ key: "a", count: 2 }], capped: true } : { records: [] }));
    await runtime.loadAll();
    expect([runtime.lists.deals.capped, runtime.lists.notes.capped]).toEqual([true, false]);
  });

  it("runs only the queries on changed tables and what they link to", async () => {
    const { asked, runtime } = running(() => ({ records: [] }));
    await runtime.reloadChanged(["t_notes"]);
    expect(asked).toEqual(["notes"]);
    asked.length = 0;
    await runtime.reloadChanged(["t_people"]);
    expect(asked).toEqual(["deals"]);
    asked.length = 0;
    await runtime.reloadChanged(["t_other"]);
    expect(asked).toEqual([]);
  });

  it("keeps what's shown when a live update fails, with no skeleton", async () => {
    let failing = false;
    const { runtime } = running(() => {
      if (failing) throw new Error("gone");
      return { records: [{ id: "1" }] };
    });
    await runtime.loadAll();
    failing = true;
    const update = runtime.reloadChanged(["t_notes"]);
    expect(runtime.loading.has("notes")).toBe(false);
    await update;
    expect(runtime.data.notes).toEqual([{ id: "1" }]);
    expect(runtime.attention.notes).toBe(false);
  });

  it("says a list whose read failed couldn't load, never that it uses a removed field", async () => {
    const { runtime } = running((query) => {
      if (query === "deals") throw Object.assign(new Error("Server error"), { status: 500 });
      throw Object.assign(new Error("Private"), { status: 403 });
    });
    await runtime.loadAll();
    expect([runtime.attention.deals, runtime.attention.notes]).toEqual(["failed", "private"]);
    expect(listProblem(runtime.attention.deals)).toEqual({ icon: "$warning", text: "This list couldn't load. Try again in a moment." });
    expect(listProblem(runtime.attention.notes)).toEqual({ icon: "$lock", text: "This list isn't available to you: its table is private." });
    expect(listProblem(true)).toEqual({ icon: "$warning", text: "This list needs attention: it uses a field that has been removed. Ask the Builder to tidy it." });
    expect(listProblem(false)).toBeNull();
  });
});

// A button and the screen it's on (D-161): a button that opens another screen leaves this one as it is, reading
// nothing again; any other reads the screen again quietly, its parts never flashing into skeletons.
describe("a button's screen", () => {
  const notes = { id: "t_notes", key: "notes", fields: [] };
  function running(effects) {
    const asked = [];
    // The answers wait while `held` is set, as a slow server's do, so the test sees the screen mid-read.
    const held = { promise: null, release: () => {} };
    const runtime = createScreenRuntime({
      slug: "study",
      version: "live",
      tables: [notes],
      screen: { data: { notes: { from: "notes" } }, content: [] },
      screenKey: "unit",
      params: { id: "86" },
      onEffects: () => {},
      onError: () => {},
      api: {
        query: async (_slug, { query }) => {
          asked.push(query);
          await held.promise;
          return { records: [{ id: "1" }] };
        },
        action: async () => ({ effects })
      }
    });
    return { asked, runtime, held };
  }

  it("reads nothing again when it opens another screen, or this one for another record", async () => {
    for (const go of [{ screen: "course", params: { id: "85" } }, { screen: "unit", params: { id: "87" } }]) {
      const { asked, runtime } = running([{ go }]);
      await runtime.run("content/0");
      expect(asked).toEqual([]);
    }
  });

  it("reads the screen again quietly otherwise, keeping what it shows meanwhile", async () => {
    for (const effects of [[{ notify: "Saved." }], [{ go: { screen: "unit", params: { id: "86" } } }]]) {
      const { asked, runtime, held } = running(effects);
      await runtime.loadAll();
      asked.length = 0;
      held.promise = new Promise((resolve) => { held.release = resolve; });
      const pressed = runtime.run("content/0");
      await vi.waitFor(() => expect(asked).toEqual(["notes"]));
      expect(runtime.loading.has("notes")).toBe(false);
      expect(runtime.data.notes).toEqual([{ id: "1" }]);
      held.release();
      await pressed;
      expect(asked).toEqual(["notes"]);
      expect(runtime.data.notes).toEqual([{ id: "1" }]);
    }
  });
});


// The page's scroll on a move between an app's screens (D-161): the screen on show stays until the next one is ready, so
// the page stays where it is too, and goes to the top as the next screen shows; any other move is the shell's.
describe("the page's scroll on a move between an app's screens", () => {
  const APP = "/w/you/apps/study";
  const shell = vi.fn(() => ({ top: 0 }));
  const scrollFor = (to, from, saved = null) => {
    const answer = { settled: false, position: undefined };
    Promise.resolve(appScrollBehavior(shell)({ path: to }, { path: from }, saved)).then((position) => Object.assign(answer, { settled: true, position }));
    return answer;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  it("stays until the next screen shows, then goes to the top", async () => {
    followAppScreens(APP);
    const scroll = scrollFor(`${APP}/unit/86`, `${APP}/course/85`);
    await settle();
    expect(scroll.settled).toBe(false);
    screenShown();
    await settle();
    expect(scroll).toEqual({ settled: true, position: { top: 0 } });
  });

  it("leaves opening the app, leaving it, another app and a step back to the shell", async () => {
    shell.mockClear();
    followAppScreens(APP);
    const moves = [[APP, "/w/you/apps"], ["/w/you", `${APP}/unit/86`], ["/w/you/apps/notes/list", APP], [`${APP}/unit/86`, `${APP}/course/85`, { top: 300 }]];
    const scrolls = moves.map(([to, from, saved]) => scrollFor(to, from, saved));
    await settle();
    expect(scrolls.map((scroll) => scroll.position)).toEqual(moves.map(() => ({ top: 0 })));
    expect(shell).toHaveBeenCalledTimes(moves.length);
  });

  // The shell's Up returns to the screen it left where the person was (JSKIT keeps that position in the entry's history
  // state as restoreScroll, and waits for the page to be drawn that far): an app's screen waits to show, then hands the
  // scroll to the shell, never before, so a restored position isn't cut short by a page not drawn yet.
  it("hands the scroll to the shell once the next screen shows, so Up's position waits for the page", async () => {
    const restoring = vi.fn(() => Promise.resolve({ left: 0, top: 640 }));
    followAppScreens(APP);
    const answer = { settled: false, position: undefined };
    Promise.resolve(appScrollBehavior(restoring)({ path: `${APP}/course/85` }, { path: `${APP}/unit/86` }, null)).then((position) => Object.assign(answer, { settled: true, position }));
    await settle();
    expect([answer.settled, restoring.mock.calls.length]).toEqual([false, 0]);
    screenShown();
    await settle();
    expect(restoring.mock.calls.map(([to, from, saved]) => [to.path, from.path, saved])).toEqual([[`${APP}/course/85`, `${APP}/unit/86`, null]]);
    expect(answer).toEqual({ settled: true, position: { left: 0, top: 640 } });
  });

  it("goes nowhere once the app is left before the next screen shows", async () => {
    followAppScreens(APP);
    const scroll = scrollFor(`${APP}/unit/86`, `${APP}/course/85`);
    followAppScreens(null);
    await settle();
    expect(scroll).toEqual({ settled: true, position: false });
  });
});

// A screen value set by a tap (a chip picked, an item's dialog) reads only what reads it (D-167, amended): the chips and
// the other lists stay as they are, a list that reads it keeps what it shows until its new answer, and the one record a
// dialog shows reads at once, loading until it's in, so the dialog never shows the record before.
describe("a screen value's change", () => {
  const shops = { id: "t_shops", key: "shops", fields: [{ key: "name", type: "text" }] };
  const screen = {
    state: { chosen: { type: "string", default: "" }, picked: { type: "string", default: "" } },
    data: {
      shops: { from: "shops" },
      run: { script: "shop_run", input: { shops: "=state.chosen" } },
      picked: { record: "shops", id: "=state.picked" }
    },
    content: []
  };
  // `held.promise`, while set, holds every answer, as a slow server's.
  function running() {
    const asked = [];
    const held = { promise: null };
    const runtime = createScreenRuntime({
      slug: "shopping", version: "live", tables: [shops], screen, screenKey: "run", params: {}, onEffects: () => {}, onError: () => {},
      api: {
        query: async (_slug, { query }) => {
          asked.push(query);
          await held.promise;
          return query === "picked" ? { record: { id: "4", name: "Aldi" } } : { records: [] };
        }
      }
    });
    return { asked, runtime, held };
  }

  it("reads again, quietly and after a pause, only the lists whose queries read the value that changed", async () => {
    vi.useFakeTimers();
    try {
      const { asked, runtime } = running();
      await runtime.loadAll();
      const stop = runtime.followState();
      asked.length = 0;
      runtime.state.chosen = "4";
      await vi.advanceTimersByTimeAsync(0);
      expect([asked, [...runtime.loading]], "nothing read before the pause").toEqual([[], []]);
      await vi.advanceTimersByTimeAsync(300);
      expect(asked).toEqual(["run"]);
      expect([...runtime.loading]).toEqual([]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  // Answers arrive in any order: the record picked last shows, never one picked before whose answer came later, and a
  // list read again after a write never goes back to what an older read, still on its way, answered.
  it("shows the last read's answer, whatever order the answers arrive in", async () => {
    const answers = {};
    const runtime = createScreenRuntime({
      slug: "shopping", version: "live", tables: [shops], screen, screenKey: "run", params: {}, onEffects: () => {}, onError: () => {},
      api: { query: (_slug, { query, state }) => new Promise((resolve) => { answers[`${query}:${query === "picked" ? state.picked : state.chosen}`] = resolve; }) }
    });
    runtime.state.picked = "4";
    const first = runtime.load("picked");
    runtime.state.picked = "5";
    const second = runtime.load("picked");
    answers["picked:5"]({ record: { id: "5", name: "Coles" } });
    await second;
    answers["picked:4"]({ record: { id: "4", name: "Aldi" } });
    await first;
    expect(runtime.data.picked).toEqual({ id: "5", name: "Coles" });
    // A quiet read still on its way when a newer one starts: the older answer, arriving last, is dropped.
    const before = runtime.load("shops", { quiet: true });
    const shopsBefore = answers["shops:"];
    const after = runtime.load("shops", { quiet: true });
    answers["shops:"]({ records: [{ id: "4", name: "Aldi" }, { id: "6", name: "IGA" }] });
    await after;
    shopsBefore({ records: [{ id: "4", name: "Aldi" }] });
    await before;
    expect(runtime.data.shops).toEqual([{ id: "4", name: "Aldi" }, { id: "6", name: "IGA" }]);
  });

  it("keeps a record loading until the last read of it is in", async () => {
    const answers = [];
    const runtime = createScreenRuntime({
      slug: "shopping", version: "live", tables: [shops], screen, screenKey: "run", params: {}, onEffects: () => {}, onError: () => {},
      api: { query: () => new Promise((resolve) => answers.push(resolve)) }
    });
    // A record is picked: one with no id picked is no record, asked for by nobody.
    runtime.state.picked = "5";
    const first = runtime.load("picked");
    const second = runtime.load("picked");
    answers[0]({ record: { id: "4", name: "Aldi" } });
    await first;
    expect(runtime.loading.has("picked")).toBe(true);
    answers[1]({ record: { id: "5", name: "Coles" } });
    await second;
    expect([runtime.loading.has("picked"), runtime.data.picked]).toEqual([false, { id: "5", name: "Coles" }]);
  });

  // Leaving the app ends the frame's scope: the screen value's watcher stops with it, and a read it was waiting to make
  // never goes out for an app no longer on show.
  it("stops following the screen's values when the frame that follows them goes", async () => {
    vi.useFakeTimers();
    try {
      const { asked, runtime } = running();
      await runtime.loadAll();
      const frame = effectScope();
      frame.run(() => runtime.followState());
      asked.length = 0;
      runtime.state.chosen = "4";
      await vi.advanceTimersByTimeAsync(0);
      frame.stop();
      runtime.state.picked = "4";
      await vi.advanceTimersByTimeAsync(300);
      expect(asked).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the record a screen value picks as loading at once, and reads it without a pause", async () => {
    vi.useFakeTimers();
    try {
      const { asked, runtime, held } = running();
      await runtime.loadAll();
      const stop = runtime.followState();
      asked.length = 0;
      let answer;
      held.promise = new Promise((resolve) => { answer = resolve; });
      runtime.state.picked = "4";
      await vi.advanceTimersByTimeAsync(0);
      expect([asked, runtime.loading.has("picked")]).toEqual([["picked"], true]);
      answer();
      await vi.advanceTimersByTimeAsync(300);
      expect([asked, runtime.loading.has("picked"), runtime.data.picked]).toEqual([["picked"], false, { id: "4", name: "Aldi" }]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

// A list stops at its query's page (100 records unless its limit says): read as if it were all, the rest went missing
// without a word. Its "Show more" reads the next page and adds it at the end; what's shown stays shown through a quiet
// read again (a write, a live update), and a new search or screen value starts again from the first page.
describe("a long list's pages", () => {
  const items = { id: "t_items", key: "items", fields: [{ key: "name", type: "text" }, { key: "aisle", type: "text" }] };
  const ALL = Array.from({ length: 250 }, (_, index) => ({ id: String(index + 1), name: `Thing ${index + 1}`, aisle: index < 120 ? "Dairy" : "Bakery" }));
  const screen = { state: { search: { type: "string", default: "" } }, data: { all: { from: "items", where: "=state.search == \"\" || name.contains(state.search)" } }, content: [] };
  function running() {
    const asked = [];
    const runtime = createScreenRuntime({
      slug: "shopping", version: "live", tables: [items], screen, screenKey: "items", params: {}, onEffects: () => {}, onError: () => {},
      api: {
        // As the server answers: `pages` pages from `page` in one read, at most 200 records.
        query: async (_slug, { page, pages = 1 }) => {
          const span = Math.min(pages, 2);
          asked.push(pages > 1 ? [page, pages] : page);
          return { records: ALL.slice((page - 1) * 100, (page - 1 + span) * 100), page: { size: 100, number: page, pages: span }, total: ALL.length };
        }
      }
    });
    return { asked, runtime };
  }
  const ids = (runtime) => runtime.data.all.map((record) => Number(record.id));
  const upTo = (count) => Array.from({ length: count }, (_, index) => index + 1);

  it("adds the next page at the end of what's shown, a page a press, until all of it is", async () => {
    const { asked, runtime } = running();
    await runtime.loadAll();
    expect([ids(runtime), runtime.lists.all.total]).toEqual([upTo(100), 250]);
    await runtime.showMore("all");
    expect(ids(runtime)).toEqual(upTo(200));
    await runtime.showMore("all");
    expect(ids(runtime)).toEqual(upTo(250));
    await runtime.showMore("all");
    expect(asked).toEqual([1, 2, 3]);
  });

  it("keeps every page shown through a quiet read again, in one read of them", async () => {
    const { asked, runtime } = running();
    await runtime.loadAll();
    await runtime.showMore("all");
    asked.length = 0;
    await runtime.reloadChanged(["t_items"]);
    expect(ids(runtime)).toEqual(upTo(200));
    expect(asked).toEqual([[1, 2]]);
  });

  it("reads three pages shown again as the server's 200 records, then the page past them", async () => {
    const { asked, runtime } = running();
    await runtime.loadAll();
    await runtime.showMore("all");
    await runtime.showMore("all");
    asked.length = 0;
    await runtime.reloadChanged(["t_items"]);
    expect(ids(runtime)).toEqual(upTo(250));
    expect(asked).toEqual([[1, 3], 3]);
  });

  it("starts again from the first page on a new search", async () => {
    const { asked, runtime } = running();
    await runtime.loadAll();
    await runtime.showMore("all");
    asked.length = 0;
    await runtime.browse("all", { search: "Thing" });
    expect([ids(runtime), asked]).toEqual([upTo(100), [1]]);
  });
});

// A calendar or timeline places its query's records by their days (D-140): read as the query's first page, a month past
// its first 100 records showed nothing. A query only such parts read is read for the days they show: those they open on
// at first, then the days a part moves to, unless the days read already hold them; one anything else reads is read whole.
describe("a calendar's and a timeline's days", () => {
  const deals = { id: "t_deals", key: "deals", fields: [{ key: "title", type: "text" }, { key: "due", type: "date" }, { key: "starts", type: "date" }, { key: "ends", type: "date" }] };
  const calendar = { type: "calendar", rows: "=data.dated", date: "due", title: "=row.title" };
  const timeline = { type: "timeline", rows: "=data.planned", start: "starts", end: "ends", title: "=row.title" };
  function running(content, data = { dated: { from: "deals" }, planned: { from: "deals" } }) {
    const asked = [];
    const runtime = createScreenRuntime({
      slug: "plans", version: "live", tables: [deals], screen: { data, content }, screenKey: "main", params: {}, onEffects: () => {}, onError: () => {},
      api: {
        query: async (_slug, { query, windows }) => {
          asked.push([query, windows ?? null]);
          return { records: [], page: { size: 100, number: 1, pages: 1 }, total: 0 };
        }
      }
    });
    return { asked, runtime };
  }

  it("opens on today's month for a calendar, and four weeks from this Monday for a timeline", () => {
    expect(windowedQueries({ data: {}, content: [calendar, timeline] }, "2026-12-02")).toEqual({
      dated: { '{"date":"due"}': { date: "due", from: "2026-11-30", to: "2027-01-03" } },
      planned: { '{"start":"starts","end":"ends"}': { start: "starts", end: "ends", from: "2026-11-30", to: "2026-12-27" } }
    });
  });

  it("reads a query only calendars and timelines read for their days, and again only for days it hasn't read", async () => {
    const { asked, runtime } = running([calendar, timeline]);
    await runtime.loadAll();
    const opening = Object.fromEntries(asked.map(([query, windows]) => [query, windows]));
    expect(Object.keys(opening).sort()).toEqual(["dated", "planned"]);
    expect(opening.dated).toEqual(Object.values(windowedQueries({ content: [calendar] }).dated));
    expect(opening.planned).toEqual(Object.values(windowedQueries({ content: [timeline] }).planned));
    asked.length = 0;
    const [{ from, to }] = opening.dated;
    // A week inside the month read already reads nothing; the next month reads it.
    expect(runtime.showDays("dated", { date: "due" }, from, from)).toBe(null);
    await runtime.showDays("dated", { date: "due" }, "2099-01-26", "2099-03-01");
    expect(asked).toEqual([["dated", [{ date: "due", from: "2099-01-26", to: "2099-03-01" }]]]);
    expect(runtime.showDays("dated", { date: "due" }, to, to)).not.toBe(null);
  });

  it("reads a query a list reads too whole, whatever the calendar shows", async () => {
    const list = { type: "table", rows: "=data.dated", columns: [{ label: "Title", value: "=row.title" }] };
    const { asked, runtime } = running([calendar, list], { dated: { from: "deals" } });
    await runtime.loadAll();
    expect(asked).toEqual([["dated", null]]);
    expect(runtime.showDays("dated", { date: "due" }, "2099-01-26", "2099-03-01")).toBe(null);
    expect(asked).toHaveLength(1);
  });
});
