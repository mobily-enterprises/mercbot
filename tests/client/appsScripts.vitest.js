import { describe, expect, it } from "vitest";
import { lastRunLine, scriptGroups } from "../../src/components/apps/scriptsList.js";

// BotApp Center's Scripts tab (D-35, D-202): a list grouped by app, in its name's order, each script with what it does, its
// kind and when it last ran, in a person's words.
const script = (id, app, extra = {}) => ({ id, key: `s${id}`, summary: `Does ${id}`, kind: "job", app, lastRun: null, ...extra });
const BUDGET = { slug: "budget", name: "Budget" };
const CANARY = { slug: "canary", name: "Canary" };

describe("the Scripts tab", () => {
  // The server lists them in their apps' name order (scripts.js overview); each app is one group, in that order.
  it("groups scripts by app, in the order listed", () => {
    const groups = scriptGroups([script(2, BUDGET), script(1, CANARY), script(3, CANARY)]);
    expect(groups.map((group) => [group.app.name, group.scripts.map((each) => each.id)])).toEqual([["Budget", [2]], ["Canary", [1, 3]]]);
  });

  it("says when a script last ran, from now, and a failure as such", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    expect(lastRunLine(script(1, BUDGET, { lastRun: { ok: true, at: "2026-12-02T10:00:00Z" } }), now)).toEqual({ text: "OK · 2 h ago", failed: false });
    expect(lastRunLine(script(1, BUDGET, { lastRun: { ok: false, at: "2026-12-02T11:55:00Z" } }), now)).toEqual({ text: "Failed · 5 min ago", failed: true });
    expect(lastRunLine(script(1, BUDGET), now)).toEqual({ text: "Not run yet", failed: false });
    expect(lastRunLine(script(1, BUDGET, { kind: "function" }), now)).toEqual({ text: "Runs in formulas", failed: false });
  });
});
