import { describe, expect, it } from "vitest";
import { broughtBackText, canBringBack, fieldUseLine, removedTiles, removeQuestion, widenedLines } from "../../src/components/apps/appRemoval.js";

// Removing an app (D-149): the confirmation says what removing does and that its records stay, naming the place it leaves
// and comes back from as the sidebar does (BotApp Center, D-207), its button what it does; the Removed list holds
// retired views and removed apps together, the last first, an app brought back only by an owner or admin.
describe("removing an app", () => {
  it("asks first, saying what goes, that its records stay, and where it comes back from, its button saying Remove app", () => {
    expect(removeQuestion({ name: "Budget" })).toEqual({
      title: "Remove Budget?",
      text: "It leaves BotApp Center and the sidebar, its jobs stop, its public page goes offline and its chats are put away. " +
        "Its records stay where they are, and you can bring it back as it was from Removed, in BotApp Center.",
      confirmLabel: "Remove app"
    });
  });

  it("lists retired views and removed apps together, the last first, each with what it is", () => {
    const tiles = removedTiles({
      views: [{ view: "deals", title: "Deals", icon: "chart", color: "#111111", retiredAt: "2026-11-27T10:00:00.000Z" }],
      apps: [{ app: "budget", title: "Budget", icon: "wallet", color: "#0B7A5B", picture: null, removedAt: "2026-11-28T10:00:00.000Z" }]
    });
    expect(tiles).toEqual([
      { key: "budget", kind: "app", title: "Budget", icon: "wallet", color: "#0B7A5B", picture: null, label: "Removed" },
      { key: "deals", kind: "view", title: "Deals", icon: "chart", color: "#111111", picture: null, label: "Retired view" }
    ]);
  });

  it("lets anyone bring back a view, and only owners and admins an app", () => {
    expect([canBringBack({ kind: "view" }, false), canBringBack({ kind: "app" }, false), canBringBack({ kind: "app" }, true)]).toEqual([true, false, true]);
  });

  it("says what came back", () => {
    expect(broughtBackText({ title: "Budget", renamed: false }, "Budget")).toBe("Budget is back.");
  });

  it("says its new name when another app had taken its name", () => {
    expect(broughtBackText({ title: "Budget (2)", renamed: true }, "Budget")).toBe("Budget is back, as Budget (2), because another app or view has its name.");
  });
});

// Removing a field (AP-2): what changes in each app is said by screen, in the screens' own names and plain words, never
// the Builder's words ("part", "form field") or a screen's or list's key.
describe("what removing a field changes", () => {
  const use = {
    app: "CRM",
    version: "draft",
    screens: { list: "Deals", deal_page: "Deal page" },
    changes: [
      { screen: "list", kind: "column", label: "Status" },
      { screen: "list", kind: "form field", label: "" },
      { screen: "list", kind: "form field", label: "" },
      { screen: "deal_page", kind: "part", label: "chip at content/2" },
      { screen: "deal_page", kind: "sort", label: "open" }
    ],
    widened: [{ screen: "list", query: "open" }]
  };

  it("says each app's changes by screen name, in plain words", () => {
    expect(fieldUseLine(use)).toBe("CRM (draft): on Deals, a column and 2 boxes in forms; on Deal page, something it shows and a list's order");
  });

  it("says a list's tick that goes as a tick, and several as ticks (D-35, amended 2026-12-12)", () => {
    const ticks = { app: "Chores", version: "live", screens: { list: "Today" }, changes: [{ screen: "list", kind: "tick", label: "list at content/0" }], widened: [] };
    expect(fieldUseLine(ticks)).toBe("Chores: on Today, a list's tick");
    expect(fieldUseLine({ ...ticks, changes: [...ticks.changes, { screen: "list", kind: "tick", label: "list at content/2" }] })).toBe("Chores: on Today, 2 lists' ticks");
  });

  it("says a row's switch that goes as a switch, and several as switches", () => {
    const flips = { app: "Settings", version: "live", screens: { list: "Alerts" }, changes: [{ screen: "list", kind: "switch", label: "list at content/0" }], widened: [] };
    expect([fieldUseLine(flips), fieldUseLine({ ...flips, changes: [...flips.changes, { screen: "list", kind: "switch", label: "list at content/1" }] })])
      .toEqual(["Settings: on Alerts, a row's switch", "Settings: on Alerts, 2 rows' switches"]);
  });

  it("says which screen's list will show more, by the screen's name", () => {
    expect(widenedLines(use, "Status")).toEqual(["CRM › Deals: a list there filters on Status. Without that condition, it will show more records."]);
  });
});
