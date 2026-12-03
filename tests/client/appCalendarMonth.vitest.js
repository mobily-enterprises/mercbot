import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppCalendar from "../../src/components/apps/AppCalendar.vue";

// A calendar's month (D-140) is a month at every width (UI pass, the templates' review: Calendar's Month showed a week
// at 390 and 768): from a medium window up its grid of weeks; in a compact one, where seven columns leave a card a few
// letters, the month's days that hold something, each with its cards, under the month's name. A week (`span: "week"`)
// is its week's days at every width.
const tasks = { key: "tasks", fields: [{ key: "title", type: "text", options: {} }, { key: "due", type: "date", options: {} }] };
const records = [
  { id: 1, title: "Paint", due: "2026-12-02" },
  { id: 2, title: "Sand", due: "2026-12-21" }
];
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
});
afterAll(() => vi.useRealTimers());

async function render(width, node = {}) {
  const runtime = {
    data: { tasks: records },
    loading: new Set(),
    lists: { tasks: { total: 2 } },
    moves: false,
    referenced: () => "tasks",
    queryTable: () => tasks,
    rowScope: (_rows, record) => ({ values: { row: record } }),
    evaluate: () => "",
    showDays: () => null
  };
  const app = createSSRApp({ render: () => h(AppCalendar, { node: { rows: "=data.tasks", title: "=row.title", date: "due", ...node }, path: "content/0" }) });
  app.provide(APP_SCREEN_KEY, runtime);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: width, clientHeight: 800 } }));
  return (await renderToString(app)).replace(/<!--[^]*?-->/gu, "");
}
const labels = (html) => [...html.matchAll(/data-testid="app-calendar-day"[^>]*aria-label="([^"]+)"|aria-label="([^"]+)"[^>]*data-testid="app-calendar-day"/gu)].map((found) => found[1] || found[2]);
const text = (html) => html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();

describe("a calendar's month", () => {
  it("is the month's grid of weeks from a medium window up", async () => {
    const html = await render(768);
    expect([html.includes("app-calendar__month"), labels(html).length, text(html).startsWith("December 2026")]).toEqual([true, 35, true]);
  });

  it("is the month's days that hold something, and today, in a compact window", async () => {
    const html = await render(390);
    expect(html.includes("app-calendar__month")).toBe(false);
    expect(text(html).startsWith("December 2026")).toBe(true);
    expect(labels(html)).toEqual(["Wednesday, December 2", "Thursday, December 3", "Monday, December 21"]);
  });

  it("keeps a week a week at every width", async () => {
    expect([(await labels(await render(390, { span: "week" }))).length, (await labels(await render(1280, { span: "week" }))).length]).toEqual([7, 7]);
  });
});
