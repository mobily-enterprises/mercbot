import { describe, expect, it } from "vitest";
import { paletteCommands, paletteEntries } from "../../src/components/mercbot/paletteEntries.js";
import { usePaletteRunner } from "../../src/components/mercbot/usePaletteRunner.js";

// The search palette finds the home's own apps (BotApps, D-207) by name, as the Blueprint says it finds apps: typed
// letters list them after the chats, bots and people, each named as a BotApp, and choosing one opens it the one way an
// app opens (D-202). Before anything is typed the palette lists chats and commands only.
const app = (id, name) => ({ id, slug: name.toLowerCase().replace(/ /gu, "-"), name, icon: "school", color: "#335599", picture: null });
const BOT_APPS = [app("a_budget", "Budget"), app("a_meals", "Meal planner"), app("a_school", "School runs")];
const found = (needle) => paletteEntries({
  needle,
  me: "1",
  chats: [{ id: "4", kind: "public", title: "Budget talk", people: [], bots: [], lastActivityAt: "2026-12-01T10:00:00Z" }],
  bots: [],
  people: [],
  commands: paletteCommands({ settingsSections: [], theme: "system" }),
  apps: [],
  botApps: BOT_APPS,
  routines: [],
  files: [],
  messages: []
});

describe("the search palette's BotApps", () => {
  it("lists the home's apps the typed letters find, after the chats, each named a BotApp", () => {
    expect(found("bud").map((entry) => [entry.kind, entry.title, entry.secondary])).toEqual([
      ["chat", "Budget talk", ""],
      ["botApp", "Budget", "BotApp"]
    ]);
    expect(found("meal").filter((entry) => entry.kind === "botApp").map((entry) => entry.title)).toEqual(["Meal planner"]);
  });

  it("lists none before anything is typed", () => {
    expect(found("").filter((entry) => entry.kind === "botApp")).toEqual([]);
  });

  // A view is an apps row too (D-55, `kind: "view"`), and the home's list of apps holds it: it is found once, as the view
  // the server's search finds, which opens in its viewer over what's showing, never as a BotApp in the bar (D-237: said
  // once; D-207: BotApps are the apps).
  it("finds a view once, as a view that opens in its viewer, never as a BotApp", async () => {
    const view = { ...app("a_stages", "Contacts by stage"), kind: "view" };
    const entries = paletteEntries({
      needle: "stage", me: "1", chats: [], bots: [], people: [], apps: [], routines: [], messages: [],
      commands: paletteCommands({ settingsSections: [], theme: "system" }),
      botApps: [...BOT_APPS, view],
      files: [{ kind: "view", name: "Contacts by stage", path: "contacts-by-stage", chatId: null, botId: null }]
    }).filter((entry) => entry.title === "Contacts by stage");
    expect(entries.map((entry) => [entry.kind, entry.secondary])).toEqual([["file", "View"]]);
    const opened = [];
    const { foundFile, runPaletteEntry } = usePaletteRunner({ openBotApp: (chosen) => opened.push(chosen.slug), selectChat: () => {} });
    await runPaletteEntry(entries[0]);
    expect([opened, foundFile.value?.path]).toEqual([[], "contacts-by-stage"]);
  });

  it("opens the app chosen", async () => {
    const opened = [];
    const { runPaletteEntry } = usePaletteRunner({ openBotApp: (chosen) => opened.push(chosen.slug) });
    await runPaletteEntry(found("school").find((entry) => entry.kind === "botApp"));
    expect(opened).toEqual(["school-runs"]);
  });
});

// The palette finds what people type for it (UX pass, the palette walk: "help", "home" and "notifications" found
// nothing): the help centre, each of the person's homes, Your account by its notifications, and Settings' sections by
// their words.
describe("the search palette's words", () => {
  const typed = (needle, extra = {}) => paletteEntries({
    needle, me: "1", chats: [], bots: [], people: [], apps: [], routines: [], files: [], messages: [],
    commands: paletteCommands({ settingsSections: [{ value: "general", title: "General" }, { value: "vault", title: "Vault" }], theme: "system", homes: [{ slug: "rossi", name: "Rossi family" }, { slug: "shop", name: "The shop" }], ...extra })
  }).map((entry) => entry.title);

  it("finds the help centre by help", () => {
    expect(typed("help")).toContain("Help centre");
  });

  it("finds Your account by notifications, which are on it", () => {
    expect(typed("notifications")[0]).toBe("Your account");
  });

  it("finds each home by home and by its name", () => {
    expect(typed("home").filter((title) => title.startsWith("Home: "))).toEqual(["Home: Rossi family", "Home: The shop"]);
    expect(typed("shop")).toContain("Home: The shop");
  });
});
