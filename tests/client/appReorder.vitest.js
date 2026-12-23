import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A list or cards in their own order (D-334, appRecordOrder.js): each row is dragged onto another to go before or after
// it, and its ⋮ menu has Move up and Move down for the keyboard; each move asks the server once (runtime.move) with the
// record and the one it now goes before or after. Vuetify's menus are drawn in place, open; the screen's runtime is a
// stand-in that hears each move.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const { default: AppList } = await import("../../src/components/apps/AppList.vue");
const { default: AppCards } = await import("../../src/components/apps/AppCards.vue");

const STEPS = [
  { id: "1", name: "Mix", place: 10 },
  { id: "2", name: "Bake", place: 20 },
  { id: "3", name: "Cool", place: 30 }
];
const LIST = { type: "list", rows: "=data.all", title: "=row.name", order: "place", empty: "No steps yet." };
const CARDS = { type: "cards", rows: "=data.all", title: "=row.name", order: "place", empty: "No steps yet." };

function screenRuntime(rows, { total = rows.length, moves = true } = {}) {
  return reactive({
    data: { all: rows },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total, capped: false } },
    dialogs: {},
    state: {},
    screen: { content: [], data: { all: { from: "steps", sort: "place" } } },
    busy: { value: false },
    showsPictures: true,
    moves,
    run: vi.fn(async () => ({ effects: [] })),
    move: vi.fn(async () => true),
    filtering: () => [],
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    evaluate: (setting, scope = {}) => {
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    }
  });
}
async function draw(component, node, { rows = STEPS, total, moves } = {}) {
  const runtime = screenRuntime(rows, { total, moves });
  const drawn = await renderedWithPresses(component, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } });
  return { ...drawn, runtime };
}
/** Each row's menu items, in the order drawn. */
const menuItems = (drawn) => drawn.filter((each) => each.name === "VListItem" && each.attrs.role === "menuitem").map((each) => each.props.title);
/** The menu item `title` of the `index`th row offering it, pressed. */
const pressItem = (drawn, title, index = 0) => drawn.filter((each) => each.name === "VListItem" && each.props.title === title)[index].given.onClick();
const EVENT = { preventDefault: () => {}, stopPropagation: () => {}, dataTransfer: { setData: () => {} } };

describe("a list in its own order", () => {
  it("offers Move down on the first row, both on the middle one and Move up on the last", async () => {
    const { drawn } = await draw(AppList, LIST);
    expect(menuItems(drawn)).toEqual(["Move down", "Move up", "Move down", "Move up"]);
  });

  it("moves a row up before the one above it", async () => {
    const { drawn, runtime } = await draw(AppList, LIST);
    await pressItem(drawn, "Move up", 0);
    expect(runtime.move.mock.calls).toEqual([["content/0", "2", { before: "1" }]]);
  });

  it("moves a row down after the one below it", async () => {
    const { drawn, runtime } = await draw(AppList, LIST);
    await pressItem(drawn, "Move down", 1);
    expect(runtime.move.mock.calls).toEqual([["content/0", "2", { after: "3" }]]);
  });

  it("moves a row dragged down onto another after it, and one dragged up before it", async () => {
    const { drawn, runtime } = await draw(AppList, LIST);
    const rows = drawn.filter((each) => each.name === "AppSwipeRow");
    rows[0].given.onDragstart(EVENT);
    await rows[2].given.onDrop(EVENT);
    rows[2].given.onDragstart(EVENT);
    await rows[1].given.onDrop(EVENT);
    expect(runtime.move.mock.calls).toEqual([["content/0", "1", { after: "3" }], ["content/0", "3", { before: "2" }]]);
  });

  it("moves nothing when a row is dropped on itself", async () => {
    const { drawn, runtime } = await draw(AppList, LIST);
    const rows = drawn.filter((each) => each.name === "AppSwipeRow");
    rows[1].given.onDragstart(EVENT);
    await rows[1].given.onDrop(EVENT);
    expect(runtime.move.mock.calls).toEqual([]);
  });

  it("isn't moved on a screen that can't change its records (a version shown read-only)", async () => {
    const { drawn } = await draw(AppList, LIST, { moves: false });
    expect([menuItems(drawn), drawn.filter((each) => each.name === "AppSwipeRow").map((each) => each.attrs.draggable)]).toEqual([[], [undefined, undefined, undefined]]);
  });

  it("isn't moved while it shows only some of its records", async () => {
    const { drawn } = await draw(AppList, LIST, { total: 250 });
    expect([menuItems(drawn), drawn.filter((each) => each.name === "AppSwipeRow").map((each) => each.attrs.draggable)]).toEqual([[], [undefined, undefined, undefined]]);
  });
});

describe("a list saved before order", () => {
  it("has no moves and no drag", async () => {
    const { order, ...older } = LIST;
    const { drawn } = await draw(AppList, older);
    expect([order, menuItems(drawn), drawn.filter((each) => each.name === "AppSwipeRow").map((each) => each.attrs.draggable)]).toEqual(["place", [], [undefined, undefined, undefined]]);
  });
});

describe("cards in their own order", () => {
  it("offer Move up and Move down in each card's ⋮ menu", async () => {
    const { drawn } = await draw(AppCards, CARDS);
    expect(menuItems(drawn)).toEqual(["Move down", "Move up", "Move down", "Move up"]);
  });

  it("aren't moved on a screen that can't change its records", async () => {
    const { drawn } = await draw(AppCards, CARDS, { moves: false });
    expect([menuItems(drawn), drawn.filter((each) => each.name === "VCard").map((each) => each.attrs.draggable)]).toEqual([[], [undefined, undefined, undefined]]);
  });

  it("move a card up from its menu, and one dragged onto another after it", async () => {
    const { drawn, runtime } = await draw(AppCards, CARDS);
    await pressItem(drawn, "Move up", 1);
    const cards = drawn.filter((each) => each.name === "VCard");
    cards[0].given.onDragstart(EVENT);
    await cards[1].given.onDrop(EVENT);
    expect(runtime.move.mock.calls).toEqual([["content/0", "3", { before: "2" }], ["content/0", "1", { after: "2" }]]);
  });
});
