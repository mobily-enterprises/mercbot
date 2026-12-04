import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppChips from "../../src/components/apps/AppChips.vue";
import { rendered } from "./ssrRendered.js";

// Filter chips (D-167): one chip a row, picked by the row's `selected`; a tap runs the part's steps on the chip's row
// (its record's id, or a script's row itself), the chip pending while they run and taking no second tap meanwhile. The
// screen's runtime is a stand-in whose steps finish when the test says.
const ROWS = [{ id: "1", name: "Market", picked: true }, { id: "2", name: "Bakery", picked: false }];
const NODE = { type: "chips", rows: "=data.shops", label: "=row.name", selected: "=row.picked", do: [{ notify: "Picked" }] };

function runtimeFor({ rows = ROWS, loading = [], table = { fields: [] } } = {}) {
  const runs = [];
  let finish = () => {};
  return {
    runs,
    finish: () => finish(),
    data: { shops: rows },
    loading: new Set(loading),
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table }),
    evaluate: (setting, scope = {}) => {
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    },
    run: (path, options) => {
      runs.push([path, options.row]);
      return new Promise((resolve) => {
        finish = () => resolve({ effects: [] });
      });
    }
  };
}
/** The chips drawn on `runtime`, their setup run through `steps` first: what they drew. */
async function draw(runtime, steps) {
  return (await rendered(AppChips, { node: NODE, path: "content/3" }, steps, { provide: { [APP_SCREEN_KEY]: reactive(runtime) } })).html;
}
const words = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();

describe("filter chips", () => {
  it("draw a chip a row, the picked one filled and pressed, the other outlined", async () => {
    const html = await draw(runtimeFor());
    expect(words(html)).toBe("Market Bakery");
    const chips = html.match(/<[a-z]+\b[^>]*class="v-chip(?: [^"]*)?"[^>]*>/gu);
    expect(chips.map((chip) => /aria-pressed="(\w+)"/u.exec(chip)?.[1])).toEqual(["true", "false"]);
    expect(chips.map((chip) => chip.includes("v-chip--variant-flat"))).toEqual([true, false]);
    expect(chips.map((chip) => chip.includes("v-chip--variant-outlined"))).toEqual([false, true]);
  });

  it("hold a skeleton while their rows are read, and say there's nothing to choose from without rows", async () => {
    expect(await draw(runtimeFor({ loading: ["shops"] }))).toContain("v-skeleton-loader");
    expect(words(await draw(runtimeFor({ rows: [] })))).toBe("Nothing to choose from yet.");
  });

  it("run the part's steps on the tapped chip's record, pending until they finish, a second tap meanwhile taking nothing", async () => {
    const runtime = runtimeFor();
    let during = null;
    let after = null;
    await draw(runtime, async (setup) => {
      const tapped = setup.tap(ROWS[1]);
      setup.tap(ROWS[1]);
      during = [setup.isPending(ROWS[1]), setup.isPending(ROWS[0])];
      runtime.finish();
      await tapped;
      after = setup.isPending(ROWS[1]);
    });
    expect(runtime.runs).toEqual([["content/3/do", "2"]]);
    expect(during).toEqual([true, false]);
    expect(after).toBe(false);
  });

  it("send a script's row itself, which has no table", async () => {
    const runtime = runtimeFor({ table: null });
    await draw(runtime, async (setup) => {
      const tapped = setup.tap(ROWS[0]);
      runtime.finish();
      await tapped;
    });
    expect(runtime.runs).toEqual([["content/3/do", ROWS[0]]]);
  });
});
