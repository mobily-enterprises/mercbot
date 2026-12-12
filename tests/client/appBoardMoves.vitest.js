import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppBoard from "../../src/components/apps/AppBoard.vue";
import AppBoardCard from "../../src/components/apps/AppBoardCard.vue";
import { elements } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A board (AppBoard.vue, D-140): a column for each choice, records with no choice or one it no longer has first under
// "(none)"; a card dropped on another column takes its choice, one dropped on its own column moves nothing, and its Move
// menu offers every column but its own. A card's day picker (AppBoardCard.vue, a calendar's or timeline's) moves nothing
// to the day it's on. The screen's runtime is a stand-in keeping each move; the card's menu is drawn in place.
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h } = await import("vue");
  return { VMenu: defineComponent({ name: "VMenu", setup: (_props, { slots }) => () => h("div", { class: "v-menu" }, [slots.activator?.({ props: {} }), slots.default?.()]) }) };
});
const TASKS = { key: "tasks", fields: [{ key: "title", type: "text", options: {} }, { key: "stage", type: "choice", options: { choices: ["To do", "Done"] } }] };
const RECORDS = [
  { id: 1, title: "Paint", stage: "To do" },
  { id: 2, title: "Sand", stage: null },
  { id: 3, title: "Varnish", stage: "Done" },
  { id: 4, title: "Prime", stage: "Doing" }
];

async function draw(records = RECORDS) {
  const moves = [];
  const runtime = {
    data: { tasks: records },
    loading: new Set(),
    lists: { tasks: { total: records.length } },
    moves: true,
    referenced: () => "tasks",
    queryTable: () => TASKS,
    rowScope: (_rows, record) => ({ values: { row: record } }),
    evaluate: () => "",
    move: (path, id, to) => moves.push([path, id, to])
  };
  const page = await renderedWithPresses(AppBoard, { node: { rows: "=data.tasks", title: "=row.title", groupBy: "stage" }, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } });
  return { moves, ...page };
}
const card = (drawn, title) => drawn.find((each) => each.name === "AppBoardCard" && each.props.title === title);
const column = (setup, label) => setup.columns.find((each) => each.label === label);

describe("a board's columns", () => {
  it("come in its choices' order, records with no choice or an unknown one first under (none)", async () => {
    const { html, setup } = await draw();
    expect([elements(html, /data-testid="app-board-column"/u).map((each) => each["aria-label"]), setup.columns.map((each) => each.cards.map((record) => record.title))])
      .toEqual([["(none)", "To do", "Done"], [["Sand", "Prime"], ["Paint"], ["Varnish"]]]);
  });

  it("have no (none) column when every record has a choice it has", async () => {
    const { html } = await draw(RECORDS.slice(0, 1));
    expect(elements(html, /data-testid="app-board-column"/u).map((each) => each["aria-label"])).toEqual(["To do", "Done"]);
  });
});

describe("a board's card moved", () => {
  it("dropped on another column takes its choice", async () => {
    const page = await draw();
    pressOf(page.drawn, "AppBoardCard", "Paint", "onDrag")();
    page.setup.drop(column(page.setup, "Done"));
    expect(page.moves).toEqual([["content/0", 1, "Done"]]);
  });

  it("dropped on its own column moves nothing", async () => {
    const page = await draw();
    pressOf(page.drawn, "AppBoardCard", "Paint", "onDrag")();
    page.setup.drop(column(page.setup, "To do"));
    expect(page.moves).toEqual([]);
  });

  it("with no choice, dropped on (none) moves nothing", async () => {
    const page = await draw();
    pressOf(page.drawn, "AppBoardCard", "Sand", "onDrag")();
    page.setup.drop(column(page.setup, "(none)"));
    expect(page.moves).toEqual([]);
  });

  it("its Move menu offers every column but its own", async () => {
    const { drawn } = await draw();
    expect([card(drawn, "Paint").props.choices, card(drawn, "Sand").props.choices]).toEqual([
      [{ value: "", label: "(none)" }, { value: "Done", label: "Done" }],
      [{ value: "To do", label: "To do" }, { value: "Done", label: "Done" }]
    ]);
  });

  it("with its Move menu takes the choice picked", async () => {
    const page = await draw();
    pressOf(page.drawn, "AppBoardCard", "Paint", "onMove")("Done");
    expect(page.moves).toEqual([["content/0", 1, "Done"]]);
  });
});

describe("a card's day picker", () => {
  const picker = (chosen) => renderedWithPresses(AppBoardCard, { title: "Dentist", movable: true, day: "2026-12-03" }, { drive: (setup) => {
    setup.openMenu(true);
    if (chosen) setup.chosenDay = chosen;
  } });
  const moveButton = (drawn) => drawn.find((each) => each.name === "VBtn" && each.words === "Move").props.disabled;

  it("opens on the card's own day, its Move unavailable there", async () => {
    const { drawn, setup } = await picker(null);
    expect([setup.chosenDay, moveButton(drawn)]).toEqual(["2026-12-03", true]);
  });

  it("offers Move on another day", async () => {
    expect(moveButton((await picker("2026-12-05")).drawn)).toBe(false);
  });
});
