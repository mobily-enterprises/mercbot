import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// What the ready-made Calendars and Address books parts (AppCalendars.vue, AppAddressBooks.vue, D-246) say, drawn as the
// person reads them: a calendar being linked, an account's main calendar, one synced every 15 minutes rather than live;
// a book being read; and for either part, a draft asking to be published, a read that failed, and no account connected.
// The screen's runtime is a stand-in answering the part's read; the clock is the test's.
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
const { default: AppCalendars } = await import("../../src/components/apps/AppCalendars.vue");
const { default: AppAddressBooks } = await import("../../src/components/apps/AppAddressBooks.vue");

const NOW = new Date("2026-12-06T09:00:00Z");
beforeAll(() => vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());

const CALENDAR = { provider: "Google", account: "pat@example.com", id: "family@group", name: "Family", colour: "#9fe1e7", primary: false, writable: false, linked: null, status: null };
const BOOK = { provider: "Google", account: "pat@example.com", id: "work", name: "Work", primary: false, count: 120, linked: null, status: null };

/** The part drawn once it has read what `listed` answers (null: the read failed), on a live app or its draft. */
async function draw(component, listed, version = "live") {
  const runtime = { version, people: [], evaluate: (value) => value, loadAll: async () => {} };
  runtime.calendars = async () => listed;
  runtime.addressBooks = async () => listed;
  return renderedWithPresses(component, { node: { type: "x" }, path: "content/1" }, { provide: { [APP_SCREEN_KEY]: runtime }, drive: (setup) => setup.read() });
}
const statuses = async (component, listed) => wordsIn((await draw(component, listed)).html, /class="app-layer__status"/u);
const notes = async (component, listed, version) => wordsIn((await draw(component, listed, version)).html, /class="app-layer__note"/u).slice(1);

describe("the Calendars part's calendars", () => {
  it("says a linked calendar not synced yet is linking", async () => {
    expect(await statuses(AppCalendars, { calendars: [{ ...CALENDAR, linked: "8", status: { synced: null, live: true, problem: "", liveProblem: "", eventsIn: 0 } }], problems: [] })).toEqual(["Linking… · 0 events · Live"]);
  });

  it("says an account's main calendar is its main one", async () => {
    expect(await statuses(AppCalendars, { calendars: [{ ...CALENDAR, primary: true }], problems: [] })).toEqual(["Main calendar"]);
  });

  it("says a calendar synced but not live is synced every 15 minutes", async () => {
    expect(await statuses(AppCalendars, { calendars: [{ ...CALENDAR, linked: "8", status: { synced: "2026-12-06T08:57:00Z", live: false, problem: "", liveProblem: "", eventsIn: 1 } }], problems: [] }))
      .toEqual(["Synced 3 min ago · 1 event · Every 15 minutes"]);
  });
});

describe("the Calendars part", () => {
  it("in a draft asks for the app to be published, with no switch", async () => {
    const { html, drawn } = await draw(AppCalendars, { calendars: [CALENDAR], problems: [] }, "draft");
    expect([wordsIn(html, /class="app-layer__note"/u).slice(1), drawn.filter((each) => each.name === "MercbotSwitch")]).toEqual([["Publish the app to link calendars."], []]);
  });

  it("whose read failed says so, with Try again", async () => {
    expect(wordsIn((await draw(AppCalendars, null)).html, /role="alert"/u)).toEqual(["Your calendars couldn't be read. Try again"]);
  });

  it("with no account connected says so", async () => {
    expect(await notes(AppCalendars, { calendars: [], problems: [] })).toEqual(["No calendar account is connected yet."]);
  });
});

describe("the Address books part's books", () => {
  it("says how far a linked book being read has come", async () => {
    expect(await statuses(AppAddressBooks, { books: [{ ...BOOK, linked: "5", status: { reading: true, synced: null, problem: "", contactsIn: 30 } }], problems: [] })).toEqual(["Reading contacts… 30 of 120"]);
  });

  it("says a linked book of no known size is being read", async () => {
    expect(await statuses(AppAddressBooks, { books: [{ ...BOOK, count: null, linked: "5", status: { reading: true, synced: null, problem: "", contactsIn: 30 } }], problems: [] })).toEqual(["Reading contacts…"]);
  });
});

describe("the Address books part", () => {
  it("in a draft asks for the app to be published, with no switch", async () => {
    const { html, drawn } = await draw(AppAddressBooks, { books: [BOOK], problems: [] }, "draft");
    expect([wordsIn(html, /class="app-layer__note"/u).slice(1), drawn.filter((each) => each.name === "MercbotSwitch")]).toEqual([["Publish the app to link address books."], []]);
  });

  it("whose read failed says so, with Try again", async () => {
    expect(wordsIn((await draw(AppAddressBooks, null)).html, /role="alert"/u)).toEqual(["Your address books couldn't be read. Try again"]);
  });

  it("with no account connected says so", async () => {
    expect(await notes(AppAddressBooks, { books: [], problems: [] })).toEqual(["No contacts account is connected yet."]);
  });
});
