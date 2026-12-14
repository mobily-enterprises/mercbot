import { describe, expect, it } from "vitest";
import { EVERYONE_SECTIONS } from "../../src/components/mercbot/settingsSections.js";
import { paletteCommands, paletteEntries } from "../../src/components/mercbot/paletteEntries.js";

// What the search palette finds for what's typed (User experience pass): a name that starts with it first, then one
// with a word that does, then one that has it anywhere, then what's found by its keywords; letters scattered far apart
// in a name ("Ana" in "mAiN bot And builder") are no match.
const commands = paletteCommands({ settingsSections: EVERYONE_SECTIONS, theme: "system" });
const bot = (id, name) => ({ id, name, template: null });
const found = (needle, { bots = [], routines = [] } = {}) => paletteEntries({
  needle, me: "1", chats: [], bots, people: [], commands, apps: [], routines, files: [], messages: []
}).map((entry) => entry.title);

describe("the search palette's matching", () => {
  it("never matches on letters scattered across a name", () => {
    expect(found("ana")).toEqual([]);
    expect(found("otto", { bots: [bot("1", "Otto")] })).toEqual(["Otto"]);
  });

  it("ranks a name that starts with what was typed, then a word that does, then one that has it inside", () => {
    expect(found("ann", { bots: [bot("1", "Joanna"), bot("2", "Mia Ann"), bot("3", "Annie")] })).toEqual(["Annie", "Mia Ann", "Joanna"]);
  });

  it("ranks a command named by what was typed above one found by its keywords", () => {
    expect(found("account")).toEqual(["Your account", "Settings: Mercbot account", "Settings: General"]);
  });

  // Notifications are the person's own, on Your account, which the palette finds by them.
  it("finds Your account by notifications, which are on it", () => {
    expect(found("notif")).toEqual(["Your account"]);
  });

  it("still finds a short run of letters close together, as a quick abbreviation", () => {
    expect(found("mnn", { routines: [{ id: "4", name: "Morning news" }] })).toEqual(["Morning news"]);
  });
});
