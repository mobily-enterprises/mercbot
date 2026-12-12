import { describe, expect, it, vi } from "vitest";
import { attributes, rendered, textOf } from "./ssrRendered.js";

// What a screen reader finds in the audit trail (AppsActivity.vue, D-35): a computer's row of filters is a group named
// Filters, as the phone's sheet is, and the changes are a list named Changes, each change an item of it holding its
// words. The routes are stand-ins; the window is a computer's.
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: { tables: async () => ({ tables: [] }), list: async () => ({ apps: [] }), activity: async () => ({ events: [] }) }
}));
const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");

const AT = "2026-12-10T09:00:00.000Z";
const EVENTS = [
  { id: "2", action: "app", via: { kind: "app" }, changes: { createdApp: { name: "Pantry" } }, actor: { type: "person", name: "Ann" }, at: AT },
  { id: "1", action: "app", via: { kind: "app" }, changes: { builder: { name: "Ada" } }, actor: { type: "person", name: "Ben" }, at: AT }
];

/** The list drawn on a computer once its read is in with `events`. */
const drawn = (events) => rendered(AppsActivity, {}, (setup) => {
  setup.events = events;
  setup.loading = false;
}, { clientWidth: 1280, clientHeight: 800 });

/** The opening tag's attributes of the element whose class list holds `name`, or null. */
const tagWith = (html, name) => {
  const tag = new RegExp(`<[\\w-]+[^>]*class="(?:[^"]* )?${name}(?: [^"]*)?"[^>]*>`, "u").exec(html)?.[0];
  return tag ? attributes(tag) : null;
};

describe("the audit trail, as a screen reader finds it", () => {
  it("names a computer's row of filters as the group Filters", async () => {
    const row = tagWith((await drawn([])).html, "activity-filters");
    expect([row?.role, row?.["aria-label"]]).toEqual(["group", "Filters"]);
  });

  it("draws the changes as a list named Changes, each change an item holding its words", async () => {
    const { html } = await drawn(EVENTS);
    const list = /<div[^>]*role="list"[^>]*>/u.exec(html)?.[0];
    const items = [...html.matchAll(/<div[^>]*class="[^"]*activity-event[ "][^>]*>/gu)].map(([tag]) => attributes(tag).role);
    const words = [...html.matchAll(/<div class="activity-event__what"[^>]*>([\s\S]*?)<\/div>/gu)].map(([, inside]) => textOf(inside));
    expect([attributes(list || "")["aria-label"], items, words]).toEqual(["Changes", ["listitem", "listitem"], ["Ann created the app Pantry", "Ben made Ada the Builder"]]);
  });
});
