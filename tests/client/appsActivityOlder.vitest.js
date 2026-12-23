import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { promiseSteps } from "./settle.js";

// The audit trail (AppsActivity.vue, D-35) comes 50 changes a page: a page the server says has older ones after it
// offers Show older, which reads the changes before the last one shown and adds them under it; a page it says is the
// last offers none, however full. The route is a stand-in answering the pages the test gives it ({ events, more }),
// keeping what each read asked.
const api = vi.hoisted(() => ({ pages: [], asked: [] }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { name: "SelectField", render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    activity: async (params) => {
      api.asked.push(params.before);
      return api.pages.shift();
    }
  }
}));
const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");

const page = (from, count, more = false) => ({
  events: Array.from({ length: count }, (_, index) => ({ id: `e${from + index}`, action: "schema", changes: { builder: { name: "Ada" } }, at: "2026-12-10T09:00:00.000Z" })),
  more
});
const ids = (count, from = 1) => Array.from({ length: count }, (_, index) => `e${from + index}`);

async function open(pages) {
  api.pages = pages;
  api.asked = [];
  return renderedWithPresses(AppsActivity, { compact: true }, { drive: (setup) => setup.load() });
}
const offersOlder = (drawn) => drawn.some((each) => each.name === "VBtn" && each.words === "Show older");

describe("the audit trail's older changes", () => {
  it("a page the server says has more offers Show older", async () => {
    expect(offersOlder((await open([page(1, 50, true)])).drawn)).toBe(true);
  });

  it("a page of 50 that the server says is the last offers no Show older", async () => {
    expect(offersOlder((await open([page(1, 50)])).drawn)).toBe(false);
  });

  it("Show older reads the changes before the last one shown", async () => {
    const { drawn } = await open([page(1, 50, true), page(51, 3)]);
    await pressOf(drawn, "VBtn", "Show older")();
    expect(api.asked).toEqual([null, "e50"]);
  });

  it("Show older adds them under those shown, in order, and the last page offers no more", async () => {
    const { drawn, setup } = await open([page(1, 50, true), page(51, 3)]);
    await pressOf(drawn, "VBtn", "Show older")();
    await promiseSteps();
    expect([setup.events.map((event) => event.id), setup.more]).toEqual([ids(53), false]);
  });
});
