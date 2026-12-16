import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppSelect from "../../src/components/apps/AppSelect.vue";
import { rendered } from "./ssrRendered.js";

// A select (D-283): one line opening a menu of a query's rows, drawn by the platform as Material 3's outlined field with
// its ▾, so it always looks like something to tap; nothing picked reads "All"; with "multiple" people tick several,
// kept in the screen value joined by commas, the field showing the first and how many more. The screen's runtime is a
// stand-in holding the screen's values.
const TOPICS = Array.from({ length: 23 }, (_unused, index) => ({ id: String(index + 1), name: `Topic ${index + 1}` }));
const NODE = { type: "select", label: "Topics", bind: "state.topics", rows: "=data.topics", option: "=row.name", multiple: true };

function runtimeFor(state = { topics: "" }, { rows = TOPICS, attention = {}, refusals = {} } = {}) {
  return reactive({
    data: { topics: rows },
    attention,
    refusals,
    loading: new Set(),
    state,
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    evaluate: (setting, scope = {}) => {
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    },
    run: async () => ({ effects: [] })
  });
}
const draw = async (runtime, node = NODE, steps = undefined) => rendered(AppSelect, { node, path: "content/0" }, steps, { provide: { [APP_SCREEN_KEY]: runtime }, clientWidth: 390, clientHeight: 844 });

describe("a select", () => {
  it("is an outlined field with its name, its ▾ and All when nothing is picked", async () => {
    const { html, text } = await draw(runtimeFor());
    expect(html).toContain("v-field--variant-outlined");
    expect(html).toContain("v-select__menu-icon");
    // Its name twice: in the field and in the outline's notch it floats to.
    expect(text).toBe("Topics Topics");
    expect(html).toContain('placeholder="All"');
  });

  it("keeps several ticked joined by commas, showing the first and how many more", async () => {
    const runtime = runtimeFor();
    let offered = null;
    const { text } = await draw(runtime, NODE, (setup) => {
      offered = setup.items.length;
      setup.picked = ["3", "7", "12"];
    });
    expect(offered).toBe(23);
    expect(runtime.state.topics).toBe("3,7,12");
    expect(text).toBe("Topics Topic 3 +2 Topics");
  });

  it("keeps one picked, its value the row's own, and back to all when cleared", async () => {
    const runtime = runtimeFor({ topics: "5" });
    const one = { ...NODE, multiple: undefined, value: "=row.name" };
    let before = null;
    await draw(runtime, one, (setup) => {
      before = setup.picked;
      setup.picked = "Topic 9";
    });
    expect(before).toBe("5");
    expect(runtime.state.topics).toBe("Topic 9");
    await draw(runtime, one, (setup) => {
      setup.picked = null;
    });
    expect(runtime.state.topics).toBe("");
  });

  it("keeps one picked whole when its value has a comma in it", async () => {
    const runtime = runtimeFor({ topics: "Smith, Jo" });
    let picked = null;
    await draw(runtime, { ...NODE, multiple: undefined, value: "=row.name" }, (setup) => {
      picked = setup.picked;
    });
    expect(picked).toBe("Smith, Jo");
  });

  it("ticks each of several whole when one's value has a comma in it", async () => {
    const people = [{ id: "1", name: "Smith, Jo" }, { id: "2", name: "Lee" }];
    const runtime = runtimeFor({ topics: "Lee,Smith, Jo" }, { rows: people });
    let picked = null;
    await draw(runtime, { ...NODE, value: "=row.name" }, (setup) => {
      picked = setup.picked;
    });
    expect(picked).toEqual(["Lee", "Smith, Jo"]);
  });
});

// A select whose rows couldn't be read says why under it (D-220), never an "All" with nothing to choose and no reason.
describe("a select whose read failed", () => {
  it("says why under it, in the server's words when it refused", async () => {
    const failed = await draw(runtimeFor({ topics: "" }, { rows: [], attention: { topics: "failed" } }));
    expect(failed.text).toBe("Topics Topics This list couldn't load. Try again in a moment.");
    const refused = await draw(runtimeFor({ topics: "" }, { rows: [], attention: { topics: "failed" }, refusals: { topics: "The topics table was removed." } }));
    expect(refused.text).toBe("Topics Topics The topics table was removed.");
  });

  it("says nothing under it when its rows are in", async () => {
    const { html } = await draw(runtimeFor());
    expect(html).not.toContain("v-messages__message");
  });
});
