import { describe, expect, it } from "vitest";
import { shownApps, sidebarApps } from "../../src/components/apps/usePinnedApps.js";

// The sidebar's Apps section (D-147; D-35, 2026-12-07): the home's pinned apps in their order, then the home's other
// live apps and the apps whose bot the person talks to, in BotApp Center's order (the home's list, by name); one row an
// app, with its chat's news. A row opens the app beside the chats (D-185), with its
// chat open when the chat has something new. A row is an app, not a chat (the owner, 2 Dec): its full name and at most
// an unread dot, never its chat's last line.

const app = (id, name) => ({ id, slug: name.toLowerCase().replace(/ /gu, "-"), name, icon: "school", color: "#335599", picture: null });
const APPS = [app("a_budget", "Budget"), app("a_learn", "Learn to program"), app("a_study", "Study"), app("a_gone", "Gone")];
const chat = (id, botAppId, { unread = false, preview = "", lastActivityAt = "2026-11-28T10:00:00Z" } = {}) => ({ id, botAppId, unread, mentioned: false, preview, lastActivityAt, bots: [{ name: "Coach" }] });

describe("the sidebar's Apps section", () => {
  it("lists the pinned apps first, then the apps whose bot the person talks to, each app once", () => {
    const rows = sidebarApps({
      apps: APPS,
      pins: ["a_budget", "a_learn"],
      chats: [chat("9", "a_learn", { preview: "Try n * 2" }), chat("8", "a_study", { lastActivityAt: "2026-11-28T09:00:00Z" }), chat("7", "a_missing")],
      here: "/w/home/apps/study/lesson/4",
      addressOf: (entry) => `/w/home/apps/${entry.slug}`
    });
    expect(rows.map((row) => [row.name, row.chatId, row.detail, row.opensChat, row.selected])).toEqual([
      ["Budget", null, undefined, false, false],
      ["Learn to program", "9", undefined, false, false],
      ["Study", "8", undefined, false, true]
    ]);
  });

  it("opens a pinned app with its chat when the chat has something new, and marks it with the unread dot alone", () => {
    const news = { ...chat("9", "a_learn", { unread: true, preview: "Lesson 4 is ready" }), mentioned: true };
    const [row] = sidebarApps({ apps: APPS, pins: ["a_learn"], chats: [news], here: "/", addressOf: (entry) => `/apps/${entry.slug}` });
    expect([row.unread, row.mentioned, row.opensChat, row.detail]).toEqual([true, undefined, true, undefined]);
  });

  // A member who pinned nothing saw no Apps section at all (the owner, 7 Dec): apps are for everyone in the home (D-66).
  it("lists the home's live apps after its pins, in BotApp Center's order, never a view or an app not published yet", () => {
    const live = (entry, extra = {}) => ({ ...entry, liveVersionId: "9", kind: "app", ...extra });
    const home = [
      live(app("a_budget", "Budget")),
      app("a_draft", "Drafty"),
      live(app("a_notes", "Notes")),
      live(app("a_deals", "Deals view"), { kind: "view" }),
      live(app("a_trips", "Trips"))
    ];
    const rows = sidebarApps({ apps: home, pins: ["a_trips"], chats: [], here: "/", addressOf: (entry) => `/apps/${entry.slug}` });
    expect(rows.map((row) => [row.name, row.pinned])).toEqual([["Trips", true], ["Budget", false], ["Notes", false]]);
  });
});

describe("how much of the Apps section shows", () => {
  const row = (name, extra = {}) => ({ id: name, name, pinned: false, chatId: null, selected: false, ...extra });

  it("shows every app when the section has seven or fewer", () => {
    const rows = ["A", "B", "C", "D", "E", "F", "G"].map((name) => row(name));
    expect(shownApps(rows)).toEqual({ shown: rows, more: 0 });
  });

  it("shows seven and counts the rest as more, keeping every pinned app, app chat and the app open now in its place", () => {
    const rows = [
      ...["P1", "P2"].map((name) => row(name, { pinned: true })),
      ...["A", "B", "C", "D", "E", "F"].map((name) => row(name)),
      row("Chat", { chatId: "9" }),
      row("G"),
      row("Open", { selected: true }),
      row("H")
    ];
    const { shown, more } = shownApps(rows);
    expect(shown.map((entry) => entry.name)).toEqual(["P1", "P2", "A", "B", "C", "D", "E", "Chat", "Open"]);
    expect(more).toBe(3);
  });
});
