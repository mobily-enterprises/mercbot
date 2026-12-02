import { describe, expect, it } from "vitest";
import { showsCreateTile } from "../../src/components/apps/appsIntro.js";

// BotApp Center's "Create an app" tile (D-158): first among the apps until its dialog is read on this device, and the way
// in while the home has no apps.
describe("the Create an app tile", () => {
  it("shows until its dialog is read, then goes", () => {
    expect(showsCreateTile({ seen: false, apps: 5, showing: "all" })).toBe(true);
    expect(showsCreateTile({ seen: false, apps: 5, showing: "apps" })).toBe(true);
    expect(showsCreateTile({ seen: true, apps: 5, showing: "all" })).toBe(false);
  });

  it("stays while the home has no apps, read or not", () => {
    expect(showsCreateTile({ seen: true, apps: 0, showing: "all" })).toBe(true);
  });

  it("isn't among views or removed apps", () => {
    expect(showsCreateTile({ seen: false, apps: 5, showing: "views" })).toBe(false);
    expect(showsCreateTile({ seen: false, apps: 0, showing: "retired" })).toBe(false);
  });
});
