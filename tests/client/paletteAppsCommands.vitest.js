import { describe, expect, it } from "vitest";
import { paletteCommands, paletteEntries } from "../../src/components/mercbot/paletteEntries.js";
import { usePaletteRunner } from "../../src/components/mercbot/usePaletteRunner.js";

// The search palette finds BotApp Center and Create an app by what people type for them (normal-mode cleanup: "apps"
// found neither). They are everyone's, as BotApp Center and its Create an app are: no role hides either. BotApp Center
// opens the apps area; Create an app starts an app with the Builder, as BotApp Center's Create an app does (startApp).
const found = (needle) => paletteEntries({
  needle, me: "1", chats: [], bots: [], people: [], apps: [], botApps: [], routines: [], files: [], messages: [],
  commands: paletteCommands({ settingsSections: [], theme: "system" })
}).filter((entry) => entry.kind === "command").map((entry) => entry.title);

describe("the search palette's apps commands", () => {
  it("finds BotApp Center and Create an app by apps", () => {
    expect(found("apps").filter((title) => ["BotApp Center", "Create an app"].includes(title))).toEqual(["BotApp Center", "Create an app"]);
  });

  it("finds Create an app by make app and new app, and not BotApp Center", () => {
    expect([found("make app"), found("new app")]).toEqual([["Create an app"], ["Create an app"]]);
  });

  it("finds BotApp Center by botapps", () => {
    expect(found("botapps")).toEqual(["BotApp Center"]);
  });

  // Connect accounts was Connect apps: what people type for its old name and for what it holds still finds it.
  it("finds Connect accounts by connect apps, apps, integrations and services", () => {
    const connect = (needle) => found(needle).includes("Connect accounts");
    expect([connect("connect apps"), connect("apps"), connect("integrations"), connect("services")]).toEqual([true, true, true, true]);
  });

  it("BotApp Center opens the apps area", async () => {
    const ran = [];
    const { runPaletteEntry } = usePaletteRunner({ openAppsHome: () => ran.push("apps area"), startApp: async () => ran.push("start app") });
    await runPaletteEntry(paletteEntries({
      needle: "botapp center", me: "1", chats: [], bots: [], people: [], apps: [], routines: [], files: [], messages: [],
      commands: paletteCommands({ settingsSections: [], theme: "system" })
    })[0]);
    expect(ran).toEqual(["apps area"]);
  });

  it("Create an app starts an app with the Builder", async () => {
    const ran = [];
    const { runPaletteEntry } = usePaletteRunner({ openAppsHome: () => ran.push("apps area"), startApp: async () => ran.push("start app") });
    await runPaletteEntry(paletteEntries({
      needle: "create an app", me: "1", chats: [], bots: [], people: [], apps: [], routines: [], files: [], messages: [],
      commands: paletteCommands({ settingsSections: [], theme: "system" })
    })[0]);
    expect(ran).toEqual(["start app"]);
  });
});
