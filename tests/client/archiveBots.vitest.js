import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MercbotArchivedBotBanner from "../../src/components/mercbot/MercbotArchivedBotBanner.vue";
import MercbotBotArchive from "../../src/components/mercbot/MercbotBotArchive.vue";
import MercbotBotMain from "../../src/components/mercbot/MercbotBotMain.vue";
import { archiveBotQuestion, archiveRefusal, archivedBotLine, leftLine } from "../../src/components/mercbot/archiveBot.js";
import { builderBotId } from "../../src/components/mercbot/builderBot.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { rendered, textOf } from "./ssrRendered.js";

// Archiving a whole bot (D-108, plan 5.1): a member of the home that has left. Bots lists it under Archived bots
// (chatList.vitest.js), its card has Resume for whoever may; who may archive it and why not; the question first; the lines it shows; and its direct chat's banner
// in place of the composer. No route is called here.
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()), createHttpClient: () => ({ request: async () => ({}) }) }));

/** A component's HTML, rendered with the app's Vuetify, its apostrophes as written. */
const htmlOf = async (component, props) => (await rendered(component, props)).html;

const bot = (id, extra = {}) => ({
  id, name: `Bot ${id}`, color: "#1E86FC", shape: "cloud", isMain: false, madeBy: "1", madeByName: "Kim", template: null,
  archivedAt: null, archivedBy: null, canArchive: true, ...extra
});

beforeEach(() => {
  shellPreferences.language = "en-GB";
});

const buttons = (page) => [...page.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => textOf(inside));
const chips = (page) => [...page.matchAll(/data-chip="([^"]*)"/gu)].map(([, chip]) => chip);

describe("the home's main bot and Builder on a bot's card", () => {
  beforeEach(() => {
    builderBotId.value = "3";
  });
  afterEach(() => {
    builderBotId.value = null;
  });

  it("marks the main bot with its chip", async () => {
    expect(chips(await htmlOf(MercbotBotMain, { bot: bot("1", { isMain: true }), manages: true }))).toEqual(["main"]);
  });

  it("marks the Builder with its chip", async () => {
    expect(chips(await htmlOf(MercbotBotMain, { bot: bot("3"), manages: false }))).toEqual(["builder"]);
  });

  it("links the home's owners and admins to Settings, to change the main bot or choose one", async () => {
    expect(buttons(await htmlOf(MercbotBotMain, { bot: bot("1", { isMain: true }), manages: true }))).toEqual(["Change in Settings →"]);
    expect(buttons(await htmlOf(MercbotBotMain, { bot: bot("2"), manages: true }))).toEqual(["Main bot and Builder in Settings →"]);
  });

  it("links no one else to Settings, and shows nothing on a bot that is neither", async () => {
    expect(buttons(await htmlOf(MercbotBotMain, { bot: bot("1", { isMain: true }), manages: false })), "not theirs to choose").toEqual([]);
    expect(await htmlOf(MercbotBotMain, { bot: bot("2"), manages: false }), "neither, and not theirs to choose: nothing").not.toContain("mb-bot-main");
  });

  it("links no one to Settings from a bot that has left", async () => {
    expect(await htmlOf(MercbotBotMain, { bot: bot("2", { archivedAt: "2026-11-20T10:00:00.000Z" }), manages: true }), "it has left").not.toContain("Settings");
  });
});

describe("who may archive a bot, and why not", () => {
  it("is its maker or an owner or admin, never for the main bot or the Builder", () => {
    expect(archiveRefusal(bot("1"), null)).toBe("");
    expect(archiveRefusal(bot("1", { canArchive: false }), null)).toBe("Only its maker and the home's owners and admins can archive it.");
    expect(archiveRefusal(bot("1", { isMain: true }), null)).toBe("The main bot can't be archived. Make another bot main first.");
    expect(archiveRefusal(bot("1"), "1")).toBe("The Builder can't be archived. Choose another Builder first.");
    expect(archiveRefusal(bot("1"), "2")).toBe("");
  });

  it("asks first, saying it leaves the home's bots for everyone and its chats stay", () => {
    expect(archiveBotQuestion(bot("1"))).toEqual({
      title: "Archive Bot 1?",
      text: "Removes it for everyone. Its chats stay.",
      confirmLabel: "Archive"
    });
  });

  it("says in one line what Archive does, and for the main bot only why it can't be", async () => {
    const plain = await htmlOf(MercbotBotArchive, { bot: bot("2") });
    expect(plain).toContain("Removes Bot 2 for everyone. Its chats stay.");
    expect(buttons(plain)).toEqual(["Archive Bot 2"]);
    const main = await htmlOf(MercbotBotArchive, { bot: bot("1", { isMain: true }) });
    expect(main).toContain("The main bot can't be archived. Make another bot main first.");
    expect(main, "not both lines").not.toContain("Removes");
    expect(buttons(main)).toEqual([]);
  });

  it("says who archived it and on which day, and on Team when it left", () => {
    const at = "2026-11-21T10:00:00.000Z";
    expect(archivedBotLine({ archivedAt: at, archivedBy: "Kim" }, "en-GB")).toBe("Archived by Kim on 21 Nov 2026");
    expect(archivedBotLine({ archivedAt: at, archivedBy: "you" }, "en-GB")).toBe("Archived by you on 21 Nov 2026");
    expect(archivedBotLine({ archivedAt: at, archivedBy: null }, "en-GB"), "an account that's gone").toBe("Archived on 21 Nov 2026");
    expect(leftLine({ archivedAt: at }, "en-GB", new Date("2026-12-01T00:00:00Z"))).toBe("Bot · left 21 Nov");
    expect(leftLine({ archivedAt: at }, "en-GB", new Date("2027-02-01T00:00:00Z")), "another year's").toBe("Bot · left 21 Nov 2026");
  });
});

describe("a direct chat with a bot that has left", () => {
  const archived = bot("3", { name: "Ledger", archivedAt: "2026-11-21T10:00:00.000Z", archivedBy: "Kim" });

  it("says so in place of the composer, with Resume for whoever may", async () => {
    const banner = await htmlOf(MercbotArchivedBotBanner, { bot: archived, homeName: "Casa" });
    expect(banner).toContain("role=\"status\" aria-label=\"Left the home\"");
    expect(banner).toContain("Ledger has left Casa");
    expect(banner).toContain("Archived by Kim on 21 Nov 2026. Resume it to talk again.");
    // Its words end the button, whether or not Vue marks a slot's edges (<!--[-->, <!--]-->) around them.
    expect(banner).toMatch(/<button[^>]*aria-label="Resume Ledger"[^>]*>[\s\S]*Resume (?:<!--[[\]]-->)*<\/button>/u);
    const theirs = await htmlOf(MercbotArchivedBotBanner, { bot: { ...archived, canArchive: false }, homeName: "Casa" });
    expect(theirs).toContain("Archived by Kim on 21 Nov 2026. The person who made Ledger and the home's owners and admins can resume it.");
    expect(theirs, "no Resume for someone who may not").not.toContain("<button");
  });
});
