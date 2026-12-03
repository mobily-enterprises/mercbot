import { describe, expect, it } from "vitest";
import { showsCreateEntry, showsCreateTile } from "../../src/components/apps/appsIntro.js";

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

// A returning person (D-235, amending D-158): once the tile has gone, a compact Create an app stays in My BotApps, so
// BotApp Center always has a way to start one; never beside the tile, nor among removed apps.
describe("the compact Create an app", () => {
  it("shows once the tile has gone", () => {
    expect(showsCreateEntry({ seen: true, apps: 5, showing: "all" })).toBe(true);
    expect(showsCreateEntry({ seen: true, apps: 5, showing: "apps" })).toBe(true);
  });

  it("isn't there while the tile is, nor among views or removed apps", () => {
    expect(showsCreateEntry({ seen: false, apps: 5, showing: "all" })).toBe(false);
    expect(showsCreateEntry({ seen: true, apps: 0, showing: "all" })).toBe(false);
    expect(showsCreateEntry({ seen: true, apps: 5, showing: "views" })).toBe(false);
    expect(showsCreateEntry({ seen: true, apps: 5, showing: "retired" })).toBe(false);
  });
});
