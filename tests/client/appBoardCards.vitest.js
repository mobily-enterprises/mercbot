import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppBoard from "../../src/components/apps/AppBoard.vue";
import AppCalendar from "../../src/components/apps/AppCalendar.vue";
import AppTimeline from "../../src/components/apps/AppTimeline.vue";
import { useBoardCards } from "../../src/components/apps/useBoardCards.js";

// A board's, calendar's or timeline's card (D-198) shows a plain field as a list's line does: a link by its record's
// name, never its id; a formula says what it says.
describe("a board card's words", () => {
  const posts = {
    key: "posts",
    fields: [
      { key: "title", type: "text", options: {} },
      { key: "channel", type: "link", options: { target: "t_channels" } }
    ]
  };
  const runtime = {
    data: { shown: [] },
    loading: new Set(),
    referenced: () => "shown",
    queryTable: () => posts,
    rowScope: (_rows, record) => ({ values: { row: { ...record, channel: record.channel?.id ?? "" } } }),
    evaluate: (setting, scope) => (setting === "=row.channel" ? scope.values.row.channel : `${scope.values.row.title}!`)
  };
  const card = (subtitle) => useBoardCards({ node: { rows: "=data.shown", title: "=row.title + \"!\"", subtitle }, path: "content/0" }, runtime);
  const record = { id: "7", title: "Winter blend", channel: { id: "4016", label: "Lantern on X" } };

  it("names a linked record by its title", () => {
    expect(card("=row.channel").subtitleOf(record)).toBe("Lantern on X");
    expect(card("=row.channel").subtitleOf({ ...record, channel: null })).toBe("");
  });

  it("says what a formula works out", () => {
    expect(card("=row.channel").titleOf(record)).toBe("Winter blend!");
  });
});

// A board, calendar or timeline shows its query's first page (100 records unless its limit says): one with more says
// how many of how many it shows, as a list does, and a board's column counts never stand for the whole table.
describe("a board, calendar or timeline with more records than it shows", () => {
  const tasks = { key: "tasks", fields: [{ key: "title", type: "text", options: {} }, { key: "stage", type: "choice", options: { choices: ["Doing", "Done"] } }, { key: "due", type: "date", options: {} }] };
  const records = [
    { id: 1, title: "Paint", stage: "Doing", due: "2026-12-02" },
    { id: 2, title: "Sand", stage: "Doing", due: "2026-12-03" },
    { id: 3, title: "Varnish", stage: "Done", due: "2026-12-04" }
  ];
  async function render(component, node, total) {
    const runtime = {
      data: { tasks: records },
      loading: new Set(),
      lists: { tasks: { page: 1, more: 0, extending: false, sort: "", search: "", total, capped: false } },
      moves: false,
      referenced: () => "tasks",
      queryTable: () => tasks,
      rowScope: (_rows, record) => ({ values: { row: record } }),
      evaluate: () => "",
      // The days a calendar or timeline shows are already read, so nothing is read again (appRuntime.js showDays).
      showDays: () => null
    };
    const app = createSSRApp({ render: () => h(component, { node: { rows: "=data.tasks", title: "=row.title", ...node }, path: "content/0" }) });
    app.provide(APP_SCREEN_KEY, runtime);
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    return (await renderToString(app)).replace(/<!--[^]*?-->/gu, "");
  }
  const parts = [
    ["board", AppBoard, { groupBy: "stage" }],
    ["calendar", AppCalendar, { date: "due" }],
    ["timeline", AppTimeline, { start: "due" }]
  ];

  for (const [name, component, node] of parts) {
    it(`a ${name} says it shows the first 3 of 250`, async () => {
      expect(await render(component, node, 250)).toContain("The first 3 of 250.");
    });

    it(`a ${name} showing every record says nothing of a first page`, async () => {
      expect(await render(component, node, 3)).not.toContain("The first");
    });
  }

  it("a board's column counts say there may be more when it shows only the first records", async () => {
    const html = await render(AppBoard, { groupBy: "stage" }, 250);
    expect(html).toContain("· 2+</span>");
    expect(html).toContain("· 1+</span>");
  });

  it("a board's column counts are the columns' totals when it shows every record", async () => {
    const html = await render(AppBoard, { groupBy: "stage" }, 3);
    expect(html).toContain("· 2</span>");
    expect(html).toContain("· 1</span>");
  });
});
