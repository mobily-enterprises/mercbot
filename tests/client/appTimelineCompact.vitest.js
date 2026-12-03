import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppTimeline from "../../src/components/apps/AppTimeline.vue";

// A timeline (D-140) is four weeks from a medium window up; in a compact one (under 600px) four weeks of 32px days ran
// off the screen, its axis cut and each bar only its ⋮ (UI pass, the templates' review: projects, contracts, shifts,
// work orders at 390), so there it is one week, its days filling the width, stepping a week at a time.
const tasks = { key: "tasks", fields: [{ key: "title", type: "text", options: {} }, { key: "start", type: "date", options: {} }] };
const records = [{ id: 1, title: "Relaunch", start: "2026-12-02" }];
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
});
afterAll(() => vi.useRealTimers());

async function render(width) {
  const shown = [];
  const runtime = {
    data: { tasks: records },
    loading: new Set(),
    lists: { tasks: { total: 1 } },
    moves: false,
    referenced: () => "tasks",
    queryTable: () => tasks,
    rowScope: (_rows, record) => ({ values: { row: record } }),
    evaluate: () => "",
    showDays: (_query, _fields, from, to) => shown.push([from, to])
  };
  const app = createSSRApp({ render: () => h(AppTimeline, { node: { rows: "=data.tasks", title: "=row.title", start: "start" }, path: "content/0" }) });
  app.provide(APP_SCREEN_KEY, runtime);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: width, clientHeight: 800 } }));
  const html = await renderToString(app);
  return { days: [...html.matchAll(/data-testid="app-timeline-day"/gu)].length, read: shown.at(-1) };
}

describe("a timeline", () => {
  it("is one week in a compact window, read for that week", async () => {
    expect(await render(390)).toEqual({ days: 7, read: ["2026-11-30", "2026-12-06"] });
  });

  it("is four weeks from a medium window up", async () => {
    expect(await render(768)).toEqual({ days: 28, read: ["2026-11-30", "2026-12-27"] });
  });
});
