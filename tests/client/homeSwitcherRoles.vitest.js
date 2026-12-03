import { describe, expect, it } from "vitest";
import { switcherRole } from "../../src/components/mercbot/homesApi.js";

// The home switcher names the person's role in each home only when it tells the homes apart (UX pass: "Owner" under
// every home of a copy of one's own said nothing): with roles that differ, each says its own; with one role for all,
// none says it.
describe("the home switcher's roles", () => {
  it("are left out when the person has the same role in every home", () => {
    const homes = [{ slug: "a", role: "owner" }, { slug: "b", role: "owner" }];
    expect(homes.map((home) => switcherRole(home, homes))).toEqual(["", ""]);
  });

  it("say each home's role when they differ", () => {
    const homes = [{ slug: "a", role: "owner" }, { slug: "b", role: "member" }];
    expect(homes.map((home) => switcherRole(home, homes))).toEqual(["Owner", "Member"]);
  });
});
