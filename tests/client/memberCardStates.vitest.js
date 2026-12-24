import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { theme } from "../../src/theme/index.js";
import { nextTurn } from "./settle.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { PLACE_ALERT, buttonNamed, rendered, textOf } from "./ssrRendered.js";

// A bot's card (MercbotMemberCard.vue) while its parts are read and when they couldn't be: its Instructions' shape while
// they load, a failed read said in place with Try again (never a blank where they'd be), its Library's rows' shape while
// it loads, the template's lock said in words, its recurring tasks' failed read said in place, and Delete's question
// keeping the routine's name while it closes. The
// routes are stand-ins; the parts with screens of their own render nothing, and its questions render what they'd ask.
const api = vi.hoisted(() => ({}));
const answer = vi.hoisted(() => (name, fallback) => (...args) => (api[name] ? api[name](...args) : fallback()));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { instructions: answer("instructions", () => new Promise(() => {})), library: answer("library", () => new Promise(() => {})) }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { routinesOf: answer("routinesOf", async () => ({ routines: [] })), routinesIn: answer("routinesIn", async () => ({ routines: [] })) }
}));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { watches: answer("watches", async () => ({ watches: [] })) } }));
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
vi.mock("../../src/components/mercbot/MercbotNotesSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotRoomsMemorySection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      props: { modelValue: Boolean, title: { type: String, default: "" } },
      setup: (props) => () => h("div", { "data-question": props.title, "data-open": String(props.modelValue) })
    })
  };
});

// A picture's address (serverAddress.js), "" while `links.waiting`: inside a phone app, until its signed link comes.
const links = vi.hoisted(() => ({ waiting: false }));
vi.mock("../../src/components/mercbot/serverAddress.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, serverAddress: (path) => (links.waiting ? "" : real.serverAddress(path)) };
});

const { default: MercbotMemberCard } = await import("../../src/components/mercbot/MercbotMemberCard.vue");
const { default: MercbotRecurringTaskRow } = await import("../../src/components/mercbot/MercbotRecurringTaskRow.vue");
/** The skeleton's bones, in order, each named by its type (Vuetify's v-skeleton-loader__<type>). */
const bones = (html) => [...html.matchAll(/v-skeleton-loader__bone v-skeleton-loader__([\w-]+)/gu)].map(([, type]) => type);

const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
const CHEF = { id: "7", name: "Chef", canArchive: true, madeBy: "2" };
const INSTRUCTIONS = {
  canChange: true,
  additions: "",
  template: { tag: "cook", source: "library", instructions: "Plan the week's dinners.", skills: [], tested: null, changed: null }
};

/** Chef's card on `tab`, after `drive`, and the failures it handed the shell. */
async function card(tab, drive = () => {}) {
  shellPreferences.detailsTab = tab;
  const failures = [];
  const shown = await rendered(MercbotMemberCard, { member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF], onFailure: (error) => failures.push(error) }, drive);
  return { ...shown, failures };
}
/** The Instructions' section, as one piece of HTML. */
const section = (html) => /<section[^>]*aria-labelledby="mb-instructions-title"[\s\S]*?<\/section>/u.exec(html)?.[0] || "";

beforeEach(() => {
  for (const name of Object.keys(api)) delete api[name];
});
afterEach(() => {
  shellPreferences.detailsTab = "details";
});

describe("a bot's Instructions on its card", () => {
  it("show their shape while they're read", async () => {
    const { html } = await card("details");
    expect(section(html)).toMatch(/^<section[^>]*aria-busy="true"/u);
    expect(bones(section(html))).toEqual(["sentences", "text", "text", "paragraph", "text", "text", "text"]);
  });

  it("say they didn't load in place, with Try again, and nothing for the shell to say", async () => {
    api.instructions = async () => { throw OFFLINE; };
    const { html, failures } = await card("details", nextTurn);
    expect(section(html)).toMatch(PLACE_ALERT);
    expect(textOf(section(html))).toContain("Chef's instructions didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again");
    expect(failures).toEqual([]);
  });

  it("show once Try again reads them", async () => {
    api.instructions = async () => { throw OFFLINE; };
    const { html } = await card("details", async (setup) => {
      await nextTurn();
      api.instructions = async () => INSTRUCTIONS;
      await setup.loadInstructions();
    });
    expect(section(html)).toContain("Plan the week's dinners.");
    expect(html).not.toMatch(PLACE_ALERT);
  });

  it("say the server's own words when it refused them", async () => {
    api.instructions = async () => { throw Object.assign(new Error("Only people in this home see its bots' instructions."), { status: 403 }); };
    const { html } = await card("details", nextTurn);
    expect(textOf(section(html))).toContain("Only people in this home see its bots' instructions. Try again");
  });

  it("say the template is read-only in words a screen reader reads, not in a hidden icon's label", async () => {
    api.instructions = async () => INSTRUCTIONS;
    const { html } = await card("details", nextTurn);
    expect(html).not.toContain("aria-label=\"Read-only: the bot never changes it\"");
    expect(html).toContain("<span class=\"d-sr-only\">Read-only: the bot never changes it</span>");
  });
});

describe("a bot's additions being edited on its card", () => {
  it("save with a button that says what it saves", async () => {
    api.instructions = async () => INSTRUCTIONS;
    const { html } = await card("details", async (setup) => {
      await nextTurn();
      await setup.editAdditions();
    });
    expect(textOf(section(html))).toContain("Cancel Save additions");
  });

  it("ask before Escape discards what was typed", async () => {
    api.instructions = async () => INSTRUCTIONS;
    const { html } = await card("details", async (setup) => {
      await nextTurn();
      await setup.editAdditions();
      setup.additionsDraft = "Never book before 9.";
      setup.escapeAdditions();
    });
    expect(textOf(section(html))).toContain("Discard what you typed? Keep editing Discard");
  });
});

describe("a bot's Library on its card", () => {
  it("shows its rows' shape while it's read", async () => {
    const { html } = await card("library");
    expect(html.split("v-skeleton-loader__list-item-avatar-two-line").length - 1).toBe(3);
    expect(html).not.toContain("mb-card__skeleton");
  });
  // A failed read says so in place, with Try again, never the empty sentence ("Anything Chef makes… will be kept here.").

  it("says it didn't load in place, with Try again, never that nothing is kept there, and nothing for the shell to say", async () => {
    api.library = async () => { throw OFFLINE; };
    const { html, failures } = await card("library", nextTurn);
    expect(html).toMatch(PLACE_ALERT);
    expect(textOf(html)).toContain("Chef's library didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again");
    expect(textOf(html)).not.toContain("will be kept here");
    expect(failures).toEqual([]);
  });

  it("says the server's own words when it refused it", async () => {
    api.library = async () => { throw Object.assign(new Error("Only people in this home see its bots' library."), { status: 403, code: "bots_not_in_home" }); };
    const { html } = await card("library", nextTurn);
    expect(textOf(html)).toContain("Only people in this home see its bots' library. Try again");
  });

  it("shows what it keeps once Try again reads it", async () => {
    api.library = async () => { throw OFFLINE; };
    const { html } = await card("library", async (setup) => {
      await nextTurn();
      api.library = async () => ({ items: [{ kind: "file", name: "menu.pdf", path: "/files/bot/menu.pdf", size: 2048, createdAt: "2026-12-01T10:00:00.000Z", pinned: false }] });
      await setup.loadLibrary();
    });
    expect(textOf(html)).toContain("menu.pdf");
    expect(html).not.toMatch(PLACE_ALERT);
  });

  // A picture's thumbnail that didn't load shows a picture's icon in its square, never a blank one; the others stay.
  it("shows a picture's icon in place of a thumbnail that couldn't load", async () => {
    const picture = (name) => ({ kind: "picture", name, path: `/files/bot/Pictures/${name}`, size: 2048, createdAt: "2026-12-01T10:00:00.000Z", pinned: false });
    api.library = async () => ({ items: [picture("menu.png"), picture("cake.png")] });
    const { html } = await card("library", async (setup) => {
      await nextTurn();
      setup.thumbFailed("/files/bot/Pictures/menu.png");
    });
    const row = (name) => new RegExp(`<button[^>]*aria-label="Open ${name}"[^>]*>([\\s\\S]*?)</button>`, "u").exec(html)?.[1] || "";
    expect(row("menu.png")).not.toContain("<img");
    // The theme's $image alias, its glyph as the theme gives Vuetify (createMaterialVuetifyOptions).
    const image = createMaterialVuetifyOptions(theme).icons.aliases.image.replace(/^svg:/u, "");
    const icon = "<span class=\"mb-library__icon\"><i class=\"v-icon notranslate v-theme--light\" style=\"font-size:18px;height:18px;width:18px;\" aria-hidden=\"true\">" +
      `<svg class="v-icon__svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="img" aria-hidden="true"><path d="${image}"></path></svg></i></span>`;
    expect(row("menu.png").slice(0, icon.length)).toBe(icon);
    expect(row("cake.png")).toMatch(/^<img class="mb-library__icon mb-library__thumb" src="[^"]*cake\.png[^"]*"/u);
  });

  // The Library holds a bot's newest things and every pinned one (botLibrary.js): when older ones are left out, it says
  // so under them, never showing the newest as all it made; with none left out it says nothing.
  const MENU = { kind: "file", name: "menu.pdf", path: "/files/bot/menu.pdf", size: 2048, createdAt: "2026-12-01T10:00:00.000Z", pinned: false };
  const OLDER = "Only Chef's newest things and every pinned one are listed here. Older ones are still in the files of the chats they were made in.";
  it("says older things are left out when the server left some out", async () => {
    api.library = async () => ({ items: [MENU], older: true });
    const { html } = await card("library", nextTurn);
    expect(textOf(/<p[^>]*data-library-older[^>]*>[\s\S]*?<\/p>/u.exec(html)?.[0] || "")).toBe(OLDER);
  });

  it("says nothing of older things when every one is listed", async () => {
    api.library = async () => ({ items: [MENU], older: false });
    const { html } = await card("library", nextTurn);
    expect([textOf(html).includes("menu.pdf"), html.includes("data-library-older")]).toEqual([true, false]);
  });
});

// Inside a phone app a thumbnail's address is "" until its signed link comes (serverAddress.js): the row shows the
// picture's icon meanwhile, never a picture with no address, which the browser would count as one that couldn't load.
describe("a picture's thumbnail whose link is still asked for", () => {
  afterEach(() => { links.waiting = false; });

  it("shows the picture's icon, not a picture with no address", async () => {
    links.waiting = true;
    api.library = async () => ({ items: [{ kind: "picture", name: "menu.png", path: "/files/bot/Pictures/menu.png", size: 2048, createdAt: "2026-12-01T10:00:00.000Z", pinned: false }] });
    const { html } = await card("library", nextTurn);
    const row = /<button[^>]*aria-label="Open menu\.png"[^>]*>([\s\S]*?)<\/button>/u.exec(html)?.[1] || "";
    expect([row.includes("<img"), /^<span class="mb-library__icon"/u.test(row)]).toEqual([false, true]);
  });
});

describe("deleting a routine from a bot's card", () => {
  it("keeps the routine's name in the question while it closes", async () => {
    api.routinesOf = async () => ({ routines: [{ id: "1", name: "Daily plan", enabled: true, schedule: "Every day at 8:00", canDelete: true }] });
    shellPreferences.detailsTab = "details";
    const { drawn } = await renderedWithPresses(MercbotMemberCard, { member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF] }, { drive: nextTurn });
    // Its row as the card draws it: Delete asks, then the question is closed.
    const { html } = await renderedWithPresses(MercbotRecurringTaskRow, { ...drawn.find((each) => each.name === "MercbotRecurringTaskRow").props }, {
      drive: (row) => {
        row.items().find((item) => item.title === "Delete").run();
        row.deleting = false;
      }
    });
    expect(html).toContain("data-question=\"Delete “Daily plan”?\" data-open=\"false\"");
  });
});

// A routine's Pause, Edit and Delete are on a "…" button too, as the Library's rows and Settings → Recurring tasks have
// them: a right-click alone left them out of reach on a phone or a tablet (User experience pass).
describe("a routine on a bot's card", () => {
  it("has a button that opens its menu, named for it", async () => {
    api.routinesOf = async () => ({ routines: [{ id: "1", name: "Daily plan", enabled: true, schedule: "Every day at 8:00", chatId: "55", canDelete: true }] });
    shellPreferences.detailsTab = "details";
    const { html, drawn } = await renderedWithPresses(MercbotMemberCard, { member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF] }, { drive: nextTurn });
    const row = drawn.find((each) => each.name === "MercbotRecurringTaskRow");
    expect(html).toMatch(/<button[^>]*aria-haspopup="menu"[^>]*aria-label="More for Daily plan"|<button[^>]*aria-label="More for Daily plan"[^>]*aria-haspopup="menu"/u);
    expect(row.setup.items().map((item) => item.title)).toEqual(["Pause", "Open chat", "Delete"]);
  });
});

// Its routines and watches couldn't be read: said in place, with Try again, never as a bot with none.
describe("a bot's recurring tasks that couldn't be read", () => {
  it("say so in place, with Try again, rather than the bot seeming to have none", async () => {
    api.watches = async () => { throw Object.assign(new Error("Request failed with status 503."), { status: 503 }); };
    const { html, failures } = await card("details", nextTurn);
    const tasks = /<section[^>]*aria-labelledby="mb-card-tasks-title"[\s\S]*?<\/section>/u.exec(html)?.[0] || "";
    expect([PLACE_ALERT.test(tasks), textOf(tasks), buttonNamed(tasks, "Try again") !== null, failures]).toEqual([true, "Recurring tasks Recurring tasks didn't load. Try again", true, []]);
  });
});
