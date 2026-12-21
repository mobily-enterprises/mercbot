import { afterEach, describe, expect, it, vi } from "vitest";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { keyEvent, pressOf, renderedWithPresses } from "./ssrPresses.js";

// A bot renamed in place on its card (MercbotMemberCard.vue), by its maker or the home's owners and admins: its name
// becomes Vuetify's field, named Bot name, holding the bot's name. Enter, or leaving the field, keeps what's typed,
// trimmed; a name left empty or unchanged sends nothing; Escape keeps the old one. The field's own events (what's typed,
// a key, leaving it) are sent as the person's would be. The routes are stand-ins; the parts with screens of their own
// render nothing.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { instructions: () => new Promise(() => {}), library: () => new Promise(() => {}) } }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { routinesOf: async () => ({ routines: [] }), routinesIn: async () => ({ routines: [] }) } }));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { watches: async () => ({ watches: [] }) } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => none);
vi.mock("../../src/components/files/FileBrowser.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotArchive.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotMain.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotChangeTemplateDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotContextMenu.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotGithubReposSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotKnowledgeSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotRoomsMemorySection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);
const { default: MercbotMemberCard } = await import("../../src/components/mercbot/MercbotMemberCard.vue");

const CHEF = { id: "7", name: "Chef", canArchive: true, madeBy: "2" };

afterEach(() => {
  shellPreferences.detailsTab = "details";
});

/**
 * Chef's card with its name being renamed: its HTML, the names it sent, and its Bot name field's own events, which run
 * what the person's typing, keys and leaving the field run.
 */
async function renaming() {
  shellPreferences.detailsTab = "details";
  const renamed = [];
  const { html, drawn } = await renderedWithPresses(MercbotMemberCard, { member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF], onRename: (name) => renamed.push(name) }, {
    drive: (setup) => setup.startEdit()
  });
  const field = (event) => pressOf(drawn, "VTextField", "Bot name", event);
  return {
    html,
    renamed,
    type: (words) => field("onUpdate:modelValue")(words),
    press: (name) => field("onKeydown")(keyEvent(name)),
    leave: () => field("onBlur")(new Event("blur"))
  };
}

describe("a bot renamed in place on its card", () => {
  it("shows the field, named Bot name, with the bot's name", async () => {
    const { html } = await renaming();
    expect(/value="([^"]*)"/u.exec(html.match(/<input[^>]*aria-label="Bot name"[^>]*>/u)?.[0] || "")?.[1]).toBe("Chef");
  });

  it("keeps what's typed, trimmed, on Enter, and leaving the field after sends it no second time", async () => {
    const card = await renaming();
    card.type("  Sous-chef ");
    card.press("Enter");
    const onEnter = [...card.renamed];
    card.leave();
    expect([onEnter, card.renamed]).toEqual([["Sous-chef"], ["Sous-chef"]]);
  });

  it("keeps what's typed when the field is left", async () => {
    const card = await renaming();
    card.type("Sous-chef");
    card.leave();
    expect(card.renamed).toEqual(["Sous-chef"]);
  });

  it("sends nothing when the name is left empty", async () => {
    const card = await renaming();
    card.type("   ");
    card.press("Enter");
    expect(card.renamed).toEqual([]);
  });

  it("sends nothing when the name is unchanged", async () => {
    const card = await renaming();
    card.type(" Chef ");
    card.leave();
    expect(card.renamed).toEqual([]);
  });

  it("keeps the old name on Escape", async () => {
    const card = await renaming();
    card.type("Sous-chef");
    card.press("Escape");
    card.leave();
    expect(card.renamed).toEqual([]);
  });
});
