import { reactive, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { bareMountChild } from "./bareMount.js";

// A table's own search box (AppNode.vue) asks the screen to browse what was typed 300 ms after the last key, so a word
// typed letter by letter is one read. A part closed in that pause (the person left the screen) asks nothing more: the
// screen it would browse is gone. The screen's runtime is a stand-in counting its browses; the clock is the test's.
vi.mock("vuetify", () => ({ useTheme: () => ({ current: ref({ dark: false, colors: {} }) }) }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
const { default: AppNode } = await import("../../src/components/apps/AppNode.vue");

const contacts = { id: "t1", key: "contacts", label: "Contacts", fields: [{ key: "name", label: "Name", type: "text", options: {} }] };
const table = { type: "table", rows: "=data.people", search: "Search people", columns: [{ label: "Name", value: "=row.name" }] };

/** A screen with one list query, `people`, of Contacts, and the browses asked of it. */
function screenRuntime() {
  const browsed = [];
  const runtime = reactive({
    data: { people: [] },
    loading: new Set(),
    attention: {},
    lists: { people: { page: 1, sort: "", search: "", total: 0, capped: false } },
    dialogs: {},
    state: {},
    screen: { data: { people: { from: "contacts" } }, content: [table] },
    run: () => {},
    browse: (name, change) => browsed.push([name, change]),
    filtering: () => [],
    clearFilters: () => {},
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => contacts,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: contacts }),
    evaluate: (setting) => setting
  });
  return { runtime, browsed };
}

afterEach(() => vi.useRealTimers());

describe("a table's own search", () => {
  it("browses what was typed 300 ms after the last key", async () => {
    vi.useFakeTimers();
    const { runtime, browsed } = screenRuntime();
    const part = bareMountChild(AppNode, () => ({ node: table, path: "content/0" }), { [APP_SCREEN_KEY]: runtime });
    part.state().searchFor("An");
    part.state().searchFor("Ann");
    await vi.advanceTimersByTimeAsync(299);
    expect(browsed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(browsed).toEqual([["people", { search: "Ann" }]]);
    part.unmount();
  });

  it("asks nothing once its part has closed in the pause after a key", async () => {
    vi.useFakeTimers();
    const { runtime, browsed } = screenRuntime();
    const part = bareMountChild(AppNode, () => ({ node: table, path: "content/0" }), { [APP_SCREEN_KEY]: runtime });
    part.state().searchFor("Ann");
    part.unmount();
    await vi.advanceTimersByTimeAsync(300);
    expect(browsed).toEqual([]);
  });
});
