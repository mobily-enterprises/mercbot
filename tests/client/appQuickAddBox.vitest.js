import { reactive } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppQuickAdd from "../../src/components/apps/AppQuickAdd.vue";
import { bareMountChild } from "./bareMount.js";

// A quick-add box (AppQuickAdd.vue, D-165): Enter runs its `onEnter` steps with what was typed, trimmed, and the box
// clears only once they ran; while it types it suggests the titles of its list's records that hold the words, searched
// on the server 250 ms after the last key. The screen's runtime is a stand-in keeping each run and browse; the clock is
// the test's.
const THINGS = { id: "t1", key: "things", label: "Things", titleField: "f_title", fields: [{ key: "f_title", label: "Title", type: "text", options: {} }] };
const TITLES = ["Milk", "Mint", "Milk", "Milo", "mi", "Bread", "Mild", "Mime", "Mirror", "Mist"];
const BOX = { type: "input", label: "Add a thing", onEnter: [{ notify: "Added" }], suggest: "=data.things" };

function screenRuntime(answer = () => ({ ran: true })) {
  const runs = [];
  const browsed = [];
  const runtime = reactive({
    data: { things: TITLES.map((title, index) => ({ id: String(index + 1), f_title: title })) },
    state: {},
    run: (steps, input) => {
      runs.push([steps, input]);
      return answer();
    },
    browse: (name, change) => browsed.push([name, change]),
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => THINGS,
    evaluate: (setting) => setting
  });
  return { runtime, runs, browsed };
}
const mount = (runtime) => bareMountChild(AppQuickAdd, () => ({ node: BOX, path: "content/0" }), { [APP_SCREEN_KEY]: runtime });

afterEach(() => vi.useRealTimers());

describe("a quick-add box's suggestions", () => {
  it("suggests at most six distinct titles holding what's typed, never the typed title itself", () => {
    const { runtime } = screenRuntime();
    const box = mount(runtime);
    box.state().typing("mi");
    expect(box.state().suggestions).toEqual(["Milk", "Mint", "Milo", "Mild", "Mime", "Mirror"]);
    box.unmount();
  });

  it("searches its list 250 ms after the last key, once", async () => {
    vi.useFakeTimers();
    const { runtime, browsed } = screenRuntime();
    const box = mount(runtime);
    box.state().typing("m");
    box.state().typing("mi ");
    await vi.advanceTimersByTimeAsync(249);
    expect(browsed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(browsed).toEqual([["things", { search: "mi" }]]);
    box.unmount();
  });
});

describe("a quick-add box's Enter", () => {
  it("runs its steps with what was typed, trimmed", async () => {
    const { runtime, runs } = screenRuntime();
    const box = mount(runtime);
    box.state().typing("  Oat milk ");
    await box.state().add();
    expect(runs).toEqual([["content/0/onEnter", { typed: "Oat milk", refused: expect.any(Function) }]]);
    box.unmount();
  });

  it("clears the box and its list's search once its steps ran", async () => {
    vi.useFakeTimers();
    const { runtime, browsed } = screenRuntime();
    const box = mount(runtime);
    box.state().typing("Oat milk");
    await box.state().add();
    await vi.advanceTimersByTimeAsync(250);
    expect([box.state().text, browsed]).toEqual(["", [["things", { search: "" }]]]);
    box.unmount();
  });

  it("keeps what was typed when its steps didn't run", async () => {
    const { runtime, browsed } = screenRuntime(() => null);
    const box = mount(runtime);
    box.state().text = "Oat milk";
    await box.state().add();
    expect([box.state().text, browsed]).toEqual(["Oat milk", []]);
    box.unmount();
  });

  it("runs nothing for a box holding only spaces", async () => {
    const { runtime, runs } = screenRuntime();
    const box = mount(runtime);
    box.state().text = "   ";
    await box.state().add();
    expect(runs).toEqual([]);
    box.unmount();
  });

  it("runs nothing for a second Enter while the first is adding", async () => {
    const finishes = [];
    const { runtime, runs } = screenRuntime(() => new Promise((resolve) => finishes.push(resolve)));
    const box = mount(runtime);
    box.state().text = "Oat milk";
    const enters = [box.state().add(), box.state().add()];
    for (const finish of finishes) finish({ ran: true });
    await Promise.all(enters);
    expect(runs).toEqual([["content/0/onEnter", { typed: "Oat milk", refused: expect.any(Function) }]]);
    box.unmount();
  });
});
