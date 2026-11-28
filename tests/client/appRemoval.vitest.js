import { describe, expect, it } from "vitest";
import { broughtBackText, canBringBack, removedTiles, removeQuestion } from "../../src/components/apps/appRemoval.js";

// Removing an app (D-149): the confirmation says what removing does and that its records stay; the Removed list holds
// retired views and removed apps together, the last first, an app brought back only by an owner or admin.
describe("removing an app", () => {
  it("asks first, saying what goes, that its records stay, and where it comes back from", () => {
    expect(removeQuestion({ name: "Budget" })).toEqual({
      title: "Remove Budget?",
      text: "It leaves Apps and the sidebar, its jobs stop, its public page goes offline and its chats are put away. " +
        "Its records stay where they are, and you can bring it back as it was from Removed, in Apps."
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

  it("says what came back, and its new name when another app had taken it", () => {
    expect(broughtBackText({ title: "Budget", renamed: false }, "Budget")).toBe("Budget is back.");
    expect(broughtBackText({ title: "Budget (2)", renamed: true }, "Budget")).toBe("Budget is back, as Budget (2), because another app or view has its name.");
  });
});
