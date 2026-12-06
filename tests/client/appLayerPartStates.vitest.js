import { afterEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, elements, rendered } from "./ssrRendered.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";

// The Calendars and Address books parts (D-246, D-249) as a person meets them (the quality pass, 2026-12-06): how long
// ago a calendar or book last came in, said in minutes, hours or days; the wait drawn in their rows' shape and said to a
// screen reader; a failed first read's Try again sent once while it runs; a book's reading named; and each row's
// buttons naming the row they act on. Rendered with the app's Vuetify; the screen's runtime is a stand-in.
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
const { syncedWords } = await import("../../src/components/apps/layerPart.js");
const { default: AppCalendars } = await import("../../src/components/apps/AppCalendars.vue");
const { default: AppAddressBooks } = await import("../../src/components/apps/AppAddressBooks.vue");

const NOW = new Date("2026-12-06T09:00:00Z");
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60000).toISOString();
afterEach(() => vi.useRealTimers());

/** A screen's runtime answering the part's asks with `answers[op](input)`, each ask kept. */
function runtime(answers) {
  const asked = [];
  const ask = async (_path, op, input) => {
    asked.push([op, input]);
    return answers[op] ? answers[op](input) : null;
  };
  const people = [{ id: "7", name: "Pat" }, { id: "9", name: "Bo" }];
  return { asked, screen: { version: "live", evaluate: (value) => value, loadAll: async () => {}, calendars: ask, addressBooks: ask, people } };
}

const FAMILY = { provider: "Google", account: "pat@example.com", id: "fam@group", name: "Family", colour: "#9fe1e7", primary: false, writable: true, linked: "8", status: null };
const ALL = { provider: "Google", account: "Google Contacts: pat@example.com", id: "contactGroups/myContacts", name: "My Contacts", count: 1204, primary: true, linked: "4", status: null };

describe("how long ago a linked calendar or book came in", () => {
  it("says minutes within the hour, then hours within the day, then days, never thousands of minutes", () => {
    vi.useFakeTimers({ now: NOW });
    expect([0, 1, 59, 60, 119, 120, 23 * 60 + 59, 24 * 60, 3 * 24 * 60 + 5].map((minutes) => syncedWords(ago(minutes)))).toEqual([
      "Synced just now", "Synced 1 min ago", "Synced 59 min ago", "Synced 1 hour ago", "Synced 1 hour ago", "Synced 2 hours ago",
      "Synced 23 hours ago", "Synced 1 day ago", "Synced 3 days ago"
    ]);
  });
});

describe("a layer part while it reads", () => {
  it("draws its rows' shape, hidden from a screen reader, which hears that it's reading instead", async () => {
    const { screen } = runtime({ available: () => new Promise(() => {}) });
    const { html, text } = await rendered(AppCalendars, { node: { type: "calendars" }, path: "content/0" }, () => {}, { provide: { [APP_SCREEN_KEY]: screen } });
    const [status] = elements(html, /role="status"/u);
    expect([status?.["aria-busy"], text.includes("Reading your calendars…")]).toEqual(["true", true]);
    expect(elements(html, /app-layer__account app-layer__placeholder/u).map((row) => row["aria-hidden"])).toEqual(["true"]);
    expect(elements(html, /aria-label="Reading your calendars"/u)).toEqual([]);
  });

  it("an address books part says so too", async () => {
    const { screen } = runtime({ available: () => new Promise(() => {}) });
    const { html, text } = await rendered(AppAddressBooks, { node: { type: "address_books" }, path: "content/0" }, () => {}, { provide: { [APP_SCREEN_KEY]: screen } });
    expect([elements(html, /role="status"/u).length, text.includes("Reading your address books…")]).toEqual([1, true]);
  });
});

describe("a layer part whose first read failed", () => {
  it("offers Try again, which sends one read while it runs, saying it's trying and keeping its focus", async () => {
    let answer = null;
    const { asked, screen } = runtime({ available: () => answer });
    let retrying = null;
    const { html } = await rendered(AppCalendars, { node: { type: "calendars" }, path: "content/0" }, async (setup) => {
      await setup.read();
      answer = new Promise(() => {});
      retrying = setup.retry();
      setup.retry();
    }, { provide: { [APP_SCREEN_KEY]: screen } });
    expect(retrying).not.toBe(null);
    expect(asked.map(([op]) => op)).toEqual(["available", "available"]);
    // v-pending marks it unavailable in the browser (aria-disabled), never disabled, so its focus stays.
    const trying = buttonNamed(html, "Trying again…");
    expect([trying === null, "disabled" in (trying || {}), buttonNamed(html, "Try again")]).toEqual([false, false, null]);
  });
});

describe("a book being read", () => {
  it("names its progress bar by the book, and never counts more read than it holds", async () => {
    const reading = { ...ALL, status: { synced: null, problem: "", contactsIn: 1250, reading: true, newContacts: false } };
    const { screen } = runtime({ available: () => ({ books: [reading], problems: [] }) });
    const { html, text } = await rendered(AppAddressBooks, { node: { type: "address_books" }, path: "content/0" }, (setup) => setup.read(), { provide: { [APP_SCREEN_KEY]: screen } });
    expect(elements(html, /role="progressbar"/u).map((bar) => bar["aria-label"])).toEqual(["Reading All contacts"]);
    expect(text).toContain("Reading contacts… 1,250 of 1,250");
  });
});

describe("a linked row's buttons", () => {
  it("name the calendar or book they act on, as its row shows it", async () => {
    const work = { ...FAMILY, status: { synced: ago(3), live: true, problem: "", liveProblem: "", eventsIn: 2, newEvents: false } };
    const { screen } = runtime({ available: () => ({ calendars: [work], problems: [] }) });
    const calendars = await rendered(AppCalendars, { node: { type: "calendars" }, path: "content/0" }, (setup) => setup.read(), { provide: { [APP_SCREEN_KEY]: screen } });
    expect(elements(calendars.html, /aria-label="Put new events here/u).map((button) => button["aria-label"])).toEqual(["Put new events here: Family"]);
    const chosen = { ...ALL, status: { synced: ago(3), problem: "", contactsIn: 1204, reading: false, newContacts: true } };
    const books = runtime({ available: () => ({ books: [chosen], problems: [] }) });
    const { html } = await rendered(AppAddressBooks, { node: { type: "address_books" }, path: "content/0" }, (setup) => setup.read(), { provide: { [APP_SCREEN_KEY]: books.screen } });
    expect(elements(html, /aria-label="Stop putting/u).map((button) => button["aria-label"])).toEqual(["Stop putting new contacts in All contacts"]);
  });
});

// The person's answers to the quality pass's questions (6 Dec 2026): a calendar or book another member linked says who,
// and its switch and choices are read-only for anyone but its keeper or an owner or admin, the reason in words beside
// it (the server refuses as it did); and one whose provider no longer answers is still listed under its problem.
/** A switch's attributes by its name, and the words of the element its aria-describedby names. */
function switchNamed(html, name) {
  const [found] = elements(html, new RegExp(`role="switch"[^>]*aria-label="${name}"|aria-label="${name}"[^>]*role="switch"`, "u"));
  const id = found?.["aria-describedby"];
  const reason = id ? /<[^>]*id="([^"]+)"[^>]*>([^<]*)</u.exec(html.slice(html.indexOf(`id="${id}"`) - 40))?.[2]?.trim() ?? null : null;
  return { disabled: found?.["aria-disabled"] ?? null, reason };
}
const linked = (row, keeper, extra = {}) => ({
  ...row, status: { synced: ago(3), live: true, problem: "", liveProblem: "", eventsIn: 2, newEvents: false, ...keeper, ...extra }
});

describe("a calendar someone else linked", () => {
  it("says who linked it, its switch read-only with the reason beside it, and offers no choice of new events", async () => {
    const pats = linked(FAMILY, { linkedBy: "7", byYou: false, yours: false });
    const bos = linked({ ...FAMILY, account: "bo@example.com", id: "bo@group", name: "Bo's", linked: "9" }, { linkedBy: "9", byYou: true, yours: true });
    const { screen } = runtime({ available: () => ({ calendars: [pats, bos], problems: [] }) });
    const { html, text } = await rendered(AppCalendars, { node: { type: "calendars" }, path: "content/0" }, (setup) => setup.read(), { provide: { [APP_SCREEN_KEY]: screen } });
    const reason = "Linked by Pat: only they, or an owner or admin, can unlink it or choose it for new events.";
    expect([switchNamed(html, "Unlink Family, pat@example.com"), switchNamed(html, "Unlink Bo's, bo@example.com")]).toEqual([
      { disabled: "true", reason },
      { disabled: null, reason: null }
    ]);
    expect(text).toContain(reason);
    expect(elements(html, /aria-label="Put new events here/u).map((button) => button["aria-label"])).toEqual(["Put new events here: Bo's"]);
  });

  it("an owner or admin sees who linked it, and may unlink it", async () => {
    const pats = linked(FAMILY, { linkedBy: "7", byYou: false, yours: true });
    const { screen } = runtime({ available: () => ({ calendars: [pats], problems: [] }) });
    const { html, text } = await rendered(AppCalendars, { node: { type: "calendars" }, path: "content/0" }, (setup) => setup.read(), { provide: { [APP_SCREEN_KEY]: screen } });
    expect([switchNamed(html, "Unlink Family, pat@example.com"), text.includes("Linked by Pat"), text.includes("only they")]).toEqual([{ disabled: null, reason: null }, true, false]);
  });

  it("one no one is kept for says only an owner or admin may unlink it", async () => {
    const club = linked({ ...FAMILY, name: "Club" }, { linkedBy: "", byYou: false, yours: false });
    const { screen } = runtime({ available: () => ({ calendars: [club], problems: [] }) });
    const { html } = await rendered(AppCalendars, { node: { type: "calendars" }, path: "content/0" }, (setup) => setup.read(), { provide: { [APP_SCREEN_KEY]: screen } });
    expect(switchNamed(html, "Unlink Club, pat@example.com")).toEqual({ disabled: "true", reason: "Only an owner or admin can unlink it or choose it for new events." });
  });
});

describe("a linked calendar or book whose provider no longer answers", () => {
  it("is listed under its provider's problem, with its status and its switch", async () => {
    const pats = linked({ ...FAMILY, writable: false }, { linkedBy: "9", byYou: true, yours: true }, { problem: "Syncing with Google failed: Google Calendar isn't connected any more. It's tried again every 15 minutes." });
    const { screen } = runtime({ available: () => ({ calendars: [], problems: [{ provider: "Google", problem: "Google Calendar isn't connected any more", notAllowed: false, calendars: [pats] }] }) });
    const { html, text } = await rendered(AppCalendars, { node: { type: "calendars" }, path: "content/0" }, (setup) => setup.read(), { provide: { [APP_SCREEN_KEY]: screen } });
    expect(text).toContain("Google Calendar Google Calendar isn't connected any more. Connect Google Calendar Family Syncing with Google failed: Google Calendar isn't connected any more. It's tried again every 15 minutes.");
    expect(switchNamed(html, "Unlink Family, pat@example.com")).toEqual({ disabled: null, reason: null });
  });

  it("an address book too, and one someone else linked says who", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const work = { provider: "Outlook", account: "pat@work.example", id: "work", name: "Work", count: null, primary: false, linked: "b1", status: { synced: ago(3), problem: "", contactsIn: 40, reading: false, newContacts: false, linkedBy: "7", byYou: false, yours: false } };
    const { screen } = runtime({ available: () => ({ books: [], problems: [{ provider: "Outlook", problem: "Outlook isn't connected any more", notAllowed: false, books: [work] }] }) });
    const { html, text } = await rendered(AppAddressBooks, { node: { type: "address_books" }, path: "content/0" }, (setup) => setup.read(), { provide: { [APP_SCREEN_KEY]: screen } });
    expect(text).toContain("Outlook Outlook isn't connected any more. Connect Outlook Work Synced 3 min ago · 40 contacts");
    expect(switchNamed(html, "Unlink Work, pat@work.example")).toEqual({ disabled: "true", reason: "Linked by Pat: only they, or an owner or admin, can unlink it or choose it for new contacts." });
  });
});
