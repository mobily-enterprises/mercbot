import { defineComponent, h, provide } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";

// A form's link field (D-35) searched on the server as the person types: what it offers is the last search's answer,
// whichever search answers last. The screen's link choices answer only when the test says; the clock is the test's.
const calls = vi.hoisted(() => ({ searches: [], form: null }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {}, errorText: (error, fallback) => error?.message || fallback }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordFileField.vue", () => ({ default: { render: () => null } }));
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");
const tasks = { id: "t1", key: "tasks", label: "Tasks", fields: [{ key: "owner", label: "Owner", type: "link", options: { target: "t2" } }] };
const runtime = {
  data: {},
  loading: new Set(),
  people: [],
  forms: new Map(),
  referenced: () => null,
  queryTable: () => tasks,
  tableNamed: () => tasks,
  evaluate: () => undefined,
  linkChoices: (_path, _field, search) => new Promise((resolve) => calls.searches.push({ search, answer: () => resolve([{ value: search, title: `Found for ${search}` }]) }))
};
// The screen around the form; the form's own state is its component's (the tests' templates draw nothing here).
const Screen = defineComponent({
  setup() {
    provide(APP_SCREEN_KEY, runtime);
    return () => {
      const form = h(AppForm, { node: { type: "form", table: "tasks", fields: ["owner"] }, path: "content/0" });
      calls.form = form;
      return form;
    };
  }
});

afterEach(() => vi.useRealTimers());

describe("a form's link field searched as the person types", () => {
  it("offers the last search's records, even when an earlier search answers last", async () => {
    vi.useFakeTimers();
    const form = bareMount(Screen);
    const field = calls.form.component.setupState;
    field.findLinks("owner", "an");
    await vi.advanceTimersByTimeAsync(300);
    field.findLinks("owner", "ann");
    await vi.advanceTimersByTimeAsync(300);
    expect(calls.searches.map((each) => each.search)).toEqual(["an", "ann"]);
    calls.searches[1].answer();
    await vi.advanceTimersByTimeAsync(0);
    calls.searches[0].answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(field.linkItems("owner")).toEqual([{ value: "ann", title: "Found for ann" }]);
    expect(field.links.loading.owner).toBe(false);
    form.unmount();
  });

  // Vuetify puts the chosen record's title in the field's search whenever the field isn't focused (as a value is set, and
  // on every blur): that is the field showing its value, not a search, and its answer would leave the picker offering
  // only the records named like the chosen one.
  it("doesn't search for the record already chosen, and does for anything typed", async () => {
    vi.useFakeTimers();
    calls.searches.length = 0;
    const form = bareMount(Screen);
    const field = calls.form.component.setupState;
    field.links.now.owner = { value: "7", title: "Ann" };
    field.draft.owner = "7";
    field.findLinks("owner", "Ann");
    await vi.advanceTimersByTimeAsync(300);
    field.findLinks("owner", "An");
    await vi.advanceTimersByTimeAsync(300);
    expect(calls.searches.map((each) => each.search)).toEqual(["An"]);
    form.unmount();
  });
});
