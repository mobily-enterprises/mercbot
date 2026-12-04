import { describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";

// The ready-made Calendars part (D-246): it reads the calendars of the home's Google and Outlook accounts through the
// calendar layer, groups them by account, says how each linked one's sync stands, links and unlinks with its switch (and
// reads again after), offers to connect a provider it can't reach, and on a draft asks for the app to be published.
// The app's screen runtime is a stand-in answering the part's asks.
const opened = vi.hoisted(() => []);
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ openSignIn: (page, plugin) => opened.push([page, plugin.id]) }));
const { default: AppCalendars } = await import("../../src/components/apps/AppCalendars.vue");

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
  status: { synced: new Date(Date.now() - 3 * 60000).toISOString(), live: true, problem: "", liveProblem: "", eventsIn: 12 }
};
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

/** The part on a screen whose runtime answers `available` with `listed`, every ask kept. */
async function part({ listed, version = "live" }) {
  // The part reads again when its window regains focus (back from connecting an account), as a page would.
  globalThis.window ??= new EventTarget();
  const asked = [];
  const runtime = {
    version,
    evaluate: (value) => value,
    loadAll: vi.fn(async () => {}),
    calendars: vi.fn(async (path, op, input) => {
      asked.push([path, op, input]);
      return op === "available" ? listed() : { done: true };
    })
  };
  const mounted = bareMountChild(AppCalendars, () => ({ node: { type: "calendars", title: "Your calendars" }, path: "content/1" }), { [APP_SCREEN_KEY]: runtime });
  await settle();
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
    expect(state().statusOf({ ...WORK, status: { ...WORK.status, live: false, liveProblem: "Outlook won't send changes." } }).tone).toBe("warning");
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
    expect(opened.at(-1)).toEqual(["/connect", "outlook"]);
    unmount();
  });

  it("shows a CalDAV account's calendars, and connects CalDAV when it can't be reached", async () => {
    const family = { ...FAMILY, provider: "CalDAV", account: "pat at dav.example", id: "https://dav.example/cal/pat/family/" };
    const { state, unmount } = await part({ listed: () => ({ calendars: [family], problems: [{ provider: "CalDAV", problem: "CalDAV isn't connected" }] }) });
    expect(state().accounts.map((group) => [group.provider, group.account])).toEqual([["CalDAV", "pat at dav.example"]]);
    state().connect("CalDAV");
    expect(opened.at(-1)).toEqual(["/connect", "caldav"]);
    unmount();
  });

  it("shows a calendar feed, which can't take new events, and connects one when it can't be reached", async () => {
    const fixtures = { ...FAMILY, provider: "Calendar feed", account: "Club fixtures", id: "https://club.example/f.ics", writable: false };
    const { state, unmount } = await part({ listed: () => ({ calendars: [fixtures], problems: [{ provider: "Calendar feed", problem: "Calendar feed isn't connected" }] }) });
    expect(state().accounts.map((group) => [group.provider, group.account])).toEqual([["Calendar feed", "Club fixtures"]]);
    state().connect("Calendar feed");
    expect(opened.at(-1)).toEqual(["/connect", "ics-feed"]);
    unmount();
  });

  it("says who allows a provider the app may not use, without offering to connect it", async () => {
    const { state, unmount } = await part({ listed: () => ({ calendars: [], problems: [] }) });
    expect(state().problemWords({ provider: "Outlook", problem: "this app may not use outlook: …", notAllowed: true }, "Outlook")).toEqual({
      text: "This app isn't allowed to use Outlook yet. A home's owner or admin turns it on in the app's Logic tab, under Connected apps its scripts may use.",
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
});
