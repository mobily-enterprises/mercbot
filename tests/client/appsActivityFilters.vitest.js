import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { media, rule, stylesOf } from "./componentStyles.js";
import { promiseSteps } from "./settle.js";
import { buttonNamed, rendered, textOf } from "./ssrRendered.js";

// The Activity's filters on a phone (the owner's phone test, 2026-12-07): five outlined fields in a row left their
// labels as "T..", "A..", "W" and From and To cramped. Under 600px they are one Filters button, saying how many of the
// person's own filters are on, that opens a sheet of the same five fields, each with its whole label, with Clear and
// Apply; wider, the fields stay in a row that wraps rather than squeezes. A filter keeps its values and its read either
// way. The routes are stand-ins; the sheet's dialog renders its content in place, as it does once open in a browser,
// and the window is a computer's for the frame's own width rule (a bare mount has no Vuetify).
const calls = vi.hoisted(() => ({ reads: [] }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ width: { value: 1280 } }) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    tables: async () => ({ tables: [{ id: "t1", label: "Contacts", fields: [] }] }),
    list: async () => ({ apps: [{ id: "a1", name: "Leads" }] }),
    activity: async (filters) => {
      calls.reads.push(filters);
      return { events: [], actors: [{ id: "7", type: "user", name: "Ana" }] };
    }
  }
}));

const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");
const CSS = stylesOf("components/apps/AppsActivity.vue");
/** The component's CSS outside its @media blocks: what holds at every width. */
const EVERY_WIDTH = CSS.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/gu, "");

/** The Filters button's attributes and words, as the list draws it once `drive` has done with its state. */
async function filtersButton(drive) {
  const { html } = await rendered(AppsActivity, {}, drive, { clientWidth: 390, clientHeight: 800 });
  const tag = /<button[^>]*class="[^"]*activity-filters-button[^"]*"[^>]*>([\s\S]*?)<\/button>/u.exec(html);
  return { label: / aria-label="([^"]*)"/u.exec(tag?.[0] || "")?.[1] ?? null, words: textOf(tag?.[1] || "") };
}

describe("the Activity's filters on a phone", () => {
  it("are one Filters button under 600px wide, the row of fields showing only wider", () => {
    expect([rule(EVERY_WIDTH, ".activity-filters-bar").display, rule(media(CSS, "(max-width: 599px)"), ".activity-filters-bar").display, rule(media(CSS, "(max-width: 599px)"), ".activity-filters").display]).toEqual(["none", "flex", "none"]);
  });

  it("says on the Filters button how many of the person's filters are on", async () => {
    expect([await filtersButton(), await filtersButton((setup) => {
      setup.filterActor = "7";
      setup.filterFrom = "2026-11-01";
    })]).toEqual([{ label: null, words: "Filters" }, { label: "Filters: 2 on", words: "Filters 2" }]);
  });

  it("opens a sheet named Filters whose fields each have their whole label, with Clear and Apply", async () => {
    const { html } = await rendered(AppsActivity, {}, (setup) => setup.openFilters(), { clientWidth: 390, clientHeight: 800 });
    const sheet = html.slice(html.indexOf('data-testid="activity-filters-sheet"'));
    expect([
      /<h2[^>]*>([^<]*)<\/h2>/u.exec(sheet)?.[1].trim(),
      [...sheet.matchAll(/<label class="v-label v-field-label"[^>]*>([\s\S]*?)<\/label>/gu)].map(([, label]) => textOf(label)),
      Boolean(buttonNamed(sheet, "Clear")),
      Boolean(buttonNamed(sheet, "Apply"))
    ]).toEqual(["Filters", ["Table", "App", "Who", "From", "To"], true, true]);
  });

  it("starts the sheet's fields at the filters that are on", async () => {
    const list = bareMount(AppsActivity);
    await promiseSteps();
    list.setup.filterTable = "t1";
    list.setup.filterTo = "2026-12-01";
    list.setup.openFilters();
    expect({ ...list.setup.draft }).toEqual({ table: "t1", app: null, actor: null, from: "", to: "2026-12-01" });
    list.unmount();
  });

  it("reads the changes once, with exactly the filters chosen, when the sheet's Apply is pressed", async () => {
    const list = bareMount(AppsActivity);
    await promiseSteps();
    calls.reads.length = 0;
    list.setup.openFilters();
    Object.assign(list.setup.draft, { table: "t1", app: "a1", actor: "7", from: "2026-11-01", to: "2026-11-30" });
    await promiseSteps();
    expect(calls.reads, "nothing is read while the sheet is being filled in").toEqual([]);
    list.setup.applyFilters();
    await promiseSteps();
    expect([calls.reads, list.setup.filtersOpen]).toEqual([[{ table: "t1", app: "a1", actor: "7", from: "2026-11-01", to: "2026-11-30", before: null, actors: undefined }], false]);
    list.unmount();
  });

  it("takes every filter off with the sheet's Clear, as Clear filters does, and reads every change again", async () => {
    const list = bareMount(AppsActivity);
    await promiseSteps();
    list.setup.filterActor = "7";
    list.setup.filterFrom = "2026-11-01";
    await promiseSteps();
    calls.reads.length = 0;
    list.setup.openFilters();
    list.setup.clearFromSheet();
    await promiseSteps();
    expect([calls.reads, list.setup.filtersOpen, list.setup.filterCount]).toEqual([[{ table: null, app: null, actor: null, from: "", to: "", before: null, actors: undefined }], false, 0]);
    list.unmount();
  });

  it("leaves the filters as they were when the sheet is closed without Apply", async () => {
    const list = bareMount(AppsActivity);
    await promiseSteps();
    calls.reads.length = 0;
    list.setup.openFilters();
    list.setup.draft.actor = "7";
    list.setup.filtersOpen = false;
    await promiseSteps();
    expect([calls.reads, list.setup.filterActor]).toEqual([[], null]);
    list.unmount();
  });
});

describe("the Activity's filters on a computer", () => {
  it("wrap onto another line rather than squeeze a field narrower than its label", () => {
    expect([rule(EVERY_WIDTH, ".activity-filters")["flex-wrap"], rule(EVERY_WIDTH, ".activity-filter")["min-width"], rule(EVERY_WIDTH, ".activity-date")["min-width"]]).toEqual(["wrap", "180px", "160px"]);
  });
});

describe("a change's description", () => {
  const LONG = `published version 4: ${"Adds a notes field to every contact so people can keep what they agreed in their own words, ".repeat(3).trim()}`;

  it("is drawn whole, its words wrapping at any width and never cut", async () => {
    const event = { id: "1", action: "app", via: { kind: "app" }, changes: { publishedVersion: { number: 4, summary: LONG.slice("published version 4: ".length) } }, actor: { type: "user", name: "Ana" }, at: "2026-12-01T10:00:00Z" };
    const { html } = await rendered(AppsActivity, {}, (setup) => {
      setup.events = [event];
      setup.loading = false;
    }, { clientWidth: 390, clientHeight: 800 });
    const line = /<div class="activity-event__what"[^>]*>([\s\S]*?)<\/div>/u.exec(html)?.[1];
    expect([textOf(line), rule(CSS, ".activity-event__what")["overflow-wrap"], rule(CSS, ".activity-event")["min-width"]]).toEqual([`Ana ${LONG}`, "anywhere", "0"]);
  });
});
