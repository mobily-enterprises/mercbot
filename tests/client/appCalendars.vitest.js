import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { nextTurn, promiseSteps } from "./settle.js";

// The ready-made Calendars part (D-246): it reads the calendars of the home's Google and Outlook accounts through the
// calendar layer, groups them by account, says how each linked one's sync stands, links and unlinks with its switch (and
// reads again after), offers to connect a provider it can't reach, and on a draft asks for the app to be published.
// The app's screen runtime is a stand-in answering the part's asks.
const opened = vi.hoisted(() => []);
// Connect opens Connect apps on the provider, where its account is added or signed in: the home's page with
// ?connect=<app>, which the shell opens it by. The sign-in page alone can't add an account, and a CalDAV account or a
// feed is typed in, never signed in to.
vi.mock("vue-router", () => ({ useRouter: () => ({ push: (to) => opened.push(["connect", to.query?.connect, to.path]) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
const { default: AppCalendars } = await import("../../src/components/apps/AppCalendars.vue");

// Now, on a clock the tests hold: "Synced 3 min ago" is read against it, never against the host's own clock, which moves
// on between the file's load and its checks.
const NOW = new Date("2026-12-06T09:00:00Z");
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60000).toISOString();
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const FAMILY = { provider: "Google", account: "pat@example.com", id: "family@group", name: "Family", colour: "#9fe1e7", primary: false, writable: true, linked: null, status: null };
const WORK = {
  provider: "Outlook",
  account: "pat@work.example",
  id: "cal-1",
  name: "Work",
  colour: "#e74856",
  primary: true,
  writable: true,
  linked: "8",
  status: { synced: ago(3), live: true, problem: "", liveProblem: "", eventsIn: 12 }
};

/** The part on a screen whose runtime answers `available` with `listed`, every ask kept. */
async function part({ listed, version = "live", answers = {} }) {
  // The part reads again when its window regains focus (back from connecting an account), as a page would: the test's
  // own window, stubbed (and so restored after it, vite.config.mjs unstubGlobals), shared by the parts it mounts.
  if (!(globalThis.window instanceof EventTarget)) vi.stubGlobal("window", new EventTarget());
  const asked = [];
  const runtime = {
    version,
    evaluate: (value) => value,
    loadAll: vi.fn(async () => {}),
    calendars: vi.fn(async (path, op, input) => {
      asked.push([path, op, input]);
      return op === "available" ? listed() : (answers[op] ? answers[op](input) : { done: true });
    })
  };
  const mounted = bareMountChild(AppCalendars, () => ({ node: { type: "calendars", title: "Your calendars" }, path: "content/1" }), { [APP_SCREEN_KEY]: runtime });
  await promiseSteps();
  return { state: mounted.state, asked, runtime, unmount: mounted.unmount };
}

describe("the Calendars part", () => {
  it("shows each account's calendars, the linked one with how its sync stands", async () => {
    const { state, asked, unmount } = await part({ listed: () => ({ calendars: [FAMILY, WORK], problems: [] }) });
    expect(asked).toEqual([["content/1", "available", undefined]]);
    expect(state().accounts.map((group) => [group.provider, group.account, group.calendars.map((calendar) => calendar.name)])).toEqual([
      ["Google", "pat@example.com", ["Family"]],
      ["Outlook", "pat@work.example", ["Work"]]
    ]);
    expect(state().statusOf(WORK)).toEqual({ text: "Synced 3 min ago · 12 events · Live", tone: "" });
    expect(state().statusOf(FAMILY)).toEqual({ text: "", tone: "" });
    expect(state().statusOf({ ...WORK, status: { ...WORK.status, problem: "Syncing with Outlook failed: signed out." } })).toEqual({ text: "Syncing with Outlook failed: signed out.", tone: "error" });
    expect(state().statusOf({ ...WORK, status: { ...WORK.status, live: false, liveProblem: "Outlook won't send changes." } })).toEqual({
      text: "Synced 3 min ago · 12 events · Outlook won't send changes.", tone: "warning"
    });
    unmount();
  });

  it("links a calendar with its switch and unlinks one, reading again after each", async () => {
    let calendars = [FAMILY, WORK];
    const { state, asked, runtime, unmount } = await part({ listed: () => ({ calendars, problems: [] }) });
    calendars = [{ ...FAMILY, linked: "9" }, WORK];
    await state().toggle(FAMILY, true);
    expect(asked[1]).toEqual(["content/1", "link", { provider: "Google", account: "pat@example.com", id: "family@group", name: "Family", colour: "#9fe1e7" }]);
    expect(asked[2][1]).toBe("available");
    expect(state().accounts[0].calendars[0].linked).toBe("9");
    expect(runtime.loadAll).toHaveBeenCalledWith({ quiet: true });
    await state().toggle(WORK, false);
    expect(asked[3]).toEqual(["content/1", "unlink", { id: "8" }]);
    unmount();
  });

  it("draws each row as an app's list item of its lines: its name, its status, its New events line", async () => {
    const { state, unmount } = await part({ listed: () => ({ calendars: [FAMILY, WORK], problems: [] }) });
    expect(state().linesOf(FAMILY)).toBe("one");
    expect(state().linesOf({ ...FAMILY, primary: true })).toBe("two");
    expect(state().linesOf(WORK)).toBe("three");
    expect(state().linesOf({ ...WORK, writable: false })).toBe("two");
    unmount();
  });

  it("puts new events in a linked calendar with its button, and reads again", async () => {
    let calendars = [FAMILY, WORK];
    const { state, asked, unmount } = await part({ listed: () => ({ calendars, problems: [] }) });
    calendars = [FAMILY, { ...WORK, status: { ...WORK.status, newEvents: true } }];
    await state().newEventsTo(WORK);
    expect(asked.slice(1)).toEqual([["content/1", "newEvents", { id: "8" }], ["content/1", "available", undefined]]);
    expect(state().accounts[1].calendars[0].status.newEvents).toBe(true);
    unmount();
  });

  it("names a provider it can't reach, with the way to connect it", async () => {
    const { state, unmount } = await part({ listed: () => ({ calendars: [], problems: [{ provider: "Outlook", problem: "There's no connected calendar account." }] }) });
    expect(state().problems).toEqual([{ provider: "Outlook", problem: "There's no connected calendar account." }]);
    state().connect("Outlook");
    expect(opened.at(-1)).toEqual(["connect", "outlook", "/w/home/"]);
    unmount();
  });

  it("shows a CalDAV account's calendars, and connects CalDAV when it can't be reached", async () => {
    const family = { ...FAMILY, provider: "CalDAV", account: "pat at dav.example", id: "https://dav.example/cal/pat/family/" };
    const { state, unmount } = await part({ listed: () => ({ calendars: [family], problems: [{ provider: "CalDAV", problem: "CalDAV isn't connected" }] }) });
    expect(state().accounts.map((group) => [group.provider, group.account])).toEqual([["CalDAV", "pat at dav.example"]]);
    state().connect("CalDAV");
    expect(opened.at(-1)).toEqual(["connect", "caldav", "/w/home/"]);
    unmount();
  });

  it("shows a calendar feed, which can't take new events, and connects one when it can't be reached", async () => {
    const fixtures = { ...FAMILY, provider: "Calendar feed", account: "Club fixtures", id: "https://club.example/f.ics", writable: false };
    const { state, unmount } = await part({ listed: () => ({ calendars: [fixtures], problems: [{ provider: "Calendar feed", problem: "Calendar feed isn't connected" }] }) });
    expect(state().accounts.map((group) => [group.provider, group.account])).toEqual([["Calendar feed", "Club fixtures"]]);
    state().connect("Calendar feed");
    expect(opened.at(-1)).toEqual(["connect", "ics-feed", "/w/home/"]);
    unmount();
  });

  it("says who allows a provider the app may not use, without offering to connect it", async () => {
    const { state, unmount } = await part({ listed: () => ({ calendars: [], problems: [] }) });
    expect(state().problemWords({ provider: "Outlook", problem: "this app may not use outlook: …", notAllowed: true }, "Outlook")).toEqual({
      text: "This app isn't allowed to use Outlook yet. A home's owner or admin turns it on in the app's Logic tab, under Connected accounts its scripts may use.",
      connect: false
    });
    expect(state().problemWords({ provider: "Outlook", problem: "there's no connected calendar account", notAllowed: false }, "Outlook")).toEqual({
      text: "There's no connected calendar account.",
      connect: true
    });
    unmount();
  });

  it("asks nothing on a draft, which links nothing until the app is published", async () => {
    const { state, asked, unmount } = await part({ listed: () => ({ calendars: [], problems: [] }), version: "draft" });
    expect(asked).toEqual([]);
    expect(state().live).toBe(false);
    unmount();
  });

  it("says when its calendars couldn't be read, and its Try again reads them again", async () => {
    let next = null;
    const { state, unmount } = await part({ listed: () => next });
    expect(state().failed).toBe(true);
    next = { calendars: [WORK], problems: [] };
    await state().retry();
    expect([state().failed, state().accounts.map((group) => group.account)]).toEqual([false, ["pat@work.example"]]);
    unmount();
  });

  it("keeps what it showed when a later read fails", async () => {
    let next = { calendars: [WORK], problems: [] };
    const { state, unmount } = await part({ listed: () => next });
    expect([state().failed, state().accounts.map((group) => group.account)]).toEqual([false, ["pat@work.example"]]);
    next = null;
    await state().read();
    expect([state().failed, state().accounts.map((group) => group.account)]).toEqual([false, ["pat@work.example"]]);
    unmount();
  });

  it("keeps the latest read: one that ends after a later one changes nothing", async () => {
    const answers = [];
    const { state, unmount } = await part({ listed: () => new Promise((resolve) => answers.push(resolve)) });
    answers[0]({ calendars: [], problems: [] });
    await promiseSteps();
    const older = state().read();
    const newer = state().read();
    answers[2]({ calendars: [WORK], problems: [] });
    await newer;
    answers[1]({ calendars: [], problems: [] });
    await older;
    expect(state().accounts.map((group) => group.provider)).toEqual(["Outlook"]);
    unmount();
  });

  it("reads on a calendar still being linked, a page at a time, its switch free meanwhile", async () => {
    let pages = 0;
    const answers = { link: () => ({ id: "9", done: false }), sync: () => ({ done: (pages += 1) >= 3 }) };
    const { state, asked, unmount } = await part({ listed: () => ({ calendars: [FAMILY], problems: [] }), answers });
    await state().toggle(FAMILY, true);
    expect(state().pending.size).toBe(0);
    await nextTurn();
    expect(asked.filter(([, op]) => op === "sync").map(([, , input]) => input.id)).toEqual(["9", "9", "9"]);
    unmount();
  });

  it("reads again when its window regains focus (back from connecting an account), and not once closed", async () => {
    const { asked, unmount } = await part({ listed: () => ({ calendars: [WORK], problems: [] }) });
    window.dispatchEvent(new Event("focus"));
    await promiseSteps();
    expect(asked.filter(([, op]) => op === "available")).toHaveLength(2);
    unmount();
    window.dispatchEvent(new Event("focus"));
    await promiseSteps();
    expect(asked.filter(([, op]) => op === "available")).toHaveLength(2);
  });

  it("takes a row's second press while its first is still on its way as nothing", async () => {
    let release = () => {};
    const answers = { link: () => new Promise((resolve) => { release = () => resolve({ id: "9", done: true }); }) };
    const { state, asked, unmount } = await part({ listed: () => ({ calendars: [FAMILY], problems: [] }), answers });
    const first = state().toggle(FAMILY, true);
    await promiseSteps();
    await state().toggle(FAMILY, true);
    await state().newEventsTo(FAMILY);
    expect(asked.filter(([, op]) => op === "link" || op === "newEvents")).toHaveLength(1);
    release();
    await first;
    expect(state().pending.size).toBe(0);
    unmount();
  });

  it("says why changes don't come live, and lets new events stop going to a calendar", async () => {
    const why = "Google won't send changes, so they come in every 15 minutes, and it's asked again within the hour: Not Found.";
    const { state, asked, unmount } = await part({ listed: () => ({ calendars: [WORK], problems: [] }) });
    expect(state().statusOf({ ...WORK, status: { ...WORK.status, live: false, liveProblem: why } })).toEqual({ text: `Synced 3 min ago · 12 events · ${why}`, tone: "warning" });
    await state().newEventsTo({ ...WORK, status: { ...WORK.status, newEvents: true } }, false);
    expect(asked.at(-2)).toEqual(["content/1", "newEvents", { id: "" }]);
    unmount();
  });
});

describe("a provider's refusal in a part", async () => {
  const { problemWords } = await import("../../src/components/apps/layerPart.js");
  it("shows the person its first sentence: what's wrong, never the bot's next steps", () => {
    const problem = { problem: "There's no connected calendar account called pat@x.example. Offer to connect it in Connect accounts, or use the website in your browser instead." };
    expect(problemWords(problem, "Google Calendar")).toEqual({ text: "There's no connected calendar account called pat@x.example.", connect: true });
  });
  // Bug 71: Connect beside Mercbot's own fault, on an account already connected, which connecting can't mend.
  it("offers no Connect for a refusal on Mercbot's side", () => {
    const problem = { problem: "Google Contacts has no action \"contacts_info\" that apps can use", notAllowed: false, mercbotSide: true };
    expect(problemWords(problem, "Google Contacts")).toEqual({ text: "Google Contacts has no action \"contacts_info\" that apps can use.", connect: false });
  });
});

describe("the Calendars part's switches", () => {
  it("each says what it does, the calendar's name and its account, so two accounts' switches never sound alike", async () => {
    const { state, unmount } = await part({ listed: () => ({ calendars: [FAMILY, WORK], problems: [] }) });
    expect([state().labelOf(FAMILY), state().labelOf(WORK)]).toEqual(["Link Family, pat@example.com", "Unlink Work, pat@work.example"]);
    unmount();
  });
});

describe("a provider's logo in a part", () => {
  it("is the provider's own while it loads, and the part's icon once it can't be (some apps have none we may show)", async () => {
    const { state, unmount } = await part({ listed: () => ({ calendars: [WORK], problems: [] }) });
    expect(state().logos.src("outlook")).toBe("/api/plugins/outlook/logo.svg?tile=1");
    state().logos.failed("outlook");
    expect(state().logos.src("outlook")).toBe(null);
    expect(state().logos.src("google-calendar"), "another provider's logo still shows").toBe("/api/plugins/google-calendar/logo.svg?tile=1");
    unmount();
  });
});

// The screen's runtime is what the parts ask through (appRuntime.js): each ask goes to the app's own route for its part,
// with the screen and the part's path, and a refused one is the frame's to say, the part getting nothing.
describe("a layer part's ask through its screen", async () => {
  const { createScreenRuntime } = await import("../../src/components/apps/appRuntime.js");
  it("names its screen and part, and a refusal is said by the frame while the part gets nothing", async () => {
    const sent = [];
    const said = [];
    const refusal = Object.assign(new Error("A calendars part lists, links, unlinks or syncs calendars."), { status: 400 });
    const api = {
      calendars: async (slug, body) => (sent.push(["calendars", slug, body]), body.op === "delete" ? Promise.reject(refusal) : { calendars: [], problems: [] }),
      addressBooks: async (slug, body) => (sent.push(["addressBooks", slug, body]), { newContacts: "4" })
    };
    const runtime = createScreenRuntime({ slug: "family", version: "live", tables: [], screen: { content: [] }, screenKey: "calendars", params: {}, onEffects: () => {}, onError: (error) => said.push(error.message), api });
    expect(await runtime.calendars("content/1", "available")).toEqual({ calendars: [], problems: [] });
    expect(await runtime.addressBooks("content/2", "newContacts", { id: "4" })).toEqual({ newContacts: "4" });
    expect(await runtime.calendars("content/1", "delete")).toBe(null);
    expect([sent, said]).toEqual([[
      ["calendars", "family", { screen: "calendars", path: "content/1", op: "available", input: {} }],
      ["addressBooks", "family", { screen: "calendars", path: "content/2", op: "newContacts", input: { id: "4" } }],
      ["calendars", "family", { screen: "calendars", path: "content/1", op: "delete", input: {} }]
    ], ["A calendars part lists, links, unlinks or syncs calendars."]]);
  });
});
