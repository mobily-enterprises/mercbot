import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { nextTurn } from "./settle.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { elements, wordsIn } from "./ssrRendered.js";

// A bot's card (MercbotMemberCard.vue) in the states its Details and its chats you share can be in: a bot with no
// template says so, offering Choose a template to whoever may change it; a long template shows its first lines with
// Show all; the chats you share show five until Show all; a paused routine of someone else's can't be resumed here,
// and says why; and the link to all its recurring tasks opens them in Settings, for this bot. The routes are stand-ins;
// the parts with screens of their own render nothing (as in memberCardStates.vitest.js).
const api = vi.hoisted(() => ({}));
const answer = vi.hoisted(() => (name, fallback) => (...args) => (api[name] ? api[name](...args) : fallback()));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { instructions: answer("instructions", () => new Promise(() => {})), library: answer("library", () => new Promise(() => {})) }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { routinesOf: answer("routinesOf", async () => ({ routines: [] })), routinesIn: answer("routinesIn", async () => ({ routines: [] })) }
}));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { watches: async () => ({ watches: [] }) } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => none);
vi.mock("../../src/components/files/FileBrowser.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotArchive.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotMain.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotTone.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotChangeTemplateDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotContextMenu.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotGithubReposSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotKnowledgeSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotRoomsMemorySection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
const { default: MercbotMemberCard } = await import("../../src/components/mercbot/MercbotMemberCard.vue");

const CHEF = { id: "7", name: "Chef", canArchive: true, madeBy: "2" };
const template = (instructions) => ({ tag: "cook", source: "library", instructions, skills: [], tested: null, changed: null });

/** Chef's card on Details as Anna (2) sees it, with `props`, once its reads answered and `drive` ran. */
async function card(props = {}, drive = () => {}) {
  const told = [];
  const shown = await renderedWithPresses(MercbotMemberCard, { member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF], onOpenSettings: (asked) => told.push(asked), ...props }, {
    drive: async (setup) => {
      await nextTurn();
      await drive(setup);
    }
  });
  return { ...shown, told };
}

beforeEach(() => {
  for (const name of Object.keys(api)) delete api[name];
  shellPreferences.detailsTab = "details";
});
afterEach(() => {
  shellPreferences.detailsTab = "details";
});

describe("a bot with no template", () => {
  const instructions = (canChange) => async () => ({ canChange, additions: "", template: null });

  it("says it has none, offering Choose a template to whoever may change it", async () => {
    api.instructions = instructions(true);
    const { html } = await card();
    expect([wordsIn(html, /^<p class="mb-instructions__sentence"/u), html.includes("Choose a template")]).toEqual([["This bot has no template yet."], true]);
  });

  it("offers no Choose a template to anyone else", async () => {
    api.instructions = instructions(false);
    const { html } = await card();
    expect([wordsIn(html, /^<p class="mb-instructions__sentence"/u), html.includes("Choose a template")]).toEqual([["This bot has no template yet."], false]);
  });
});

describe("a bot's template's words", () => {
  /** The template's text's classes and the button under it, for `words`, opened out or not. */
  async function shown(words, allShown = false) {
    api.instructions = async () => ({ canChange: true, additions: "", template: template(words) });
    const { html } = await card({}, (setup) => { setup.allShown = allShown; });
    const text = elements(html, /^<p class="mb-instructions__text/u)[0];
    return [text.class.split(" ").sort(), wordsIn(html, /^<button[^>]*class="mb-instructions__more"/u)];
  }

  it("show their first lines, with Show all, past 420 characters", async () => {
    expect(await shown("a".repeat(421))).toEqual([["mb-instructions__text", "mb-instructions__text--clamped"], ["Show all"]]);
  });

  it("show their first lines, with Show all, past 7 lines", async () => {
    expect(await shown(["1", "2", "3", "4", "5", "6", "7", "8"].join("\n"))).toEqual([["mb-instructions__text", "mb-instructions__text--clamped"], ["Show all"]]);
  });

  it("show whole, with Show less, once opened out", async () => {
    expect(await shown("a".repeat(421), true)).toEqual([["mb-instructions__text"], ["Show less"]]);
  });

  it("show whole, with no button, at 420 characters on 7 lines", async () => {
    expect(await shown(`${"a".repeat(408)}\n1\n2\n3\n4\n5\n6`)).toEqual([["mb-instructions__text"], []]);
  });
});

describe("the chats you share with a bot", () => {
  const room = (id, at) => ({ id, kind: "private", title: `Room ${id}`, people: [{ userId: "2", name: "Anna" }], bots: [{ botId: "7", name: "Chef" }], lastActivityAt: `2026-12-0${at}T10:00:00Z` });
  const CHATS = [room("1", 1), room("2", 2), room("3", 3), room("4", 4), room("5", 5), room("6", 6)];
  const listed = (html) => [wordsIn(html, /^<span class="mb-card__chat-name"/u), wordsIn(html, /^<button[^>]*class="mb-card__more"/u)];

  it("show the five newest of six, with Show all 6", async () => {
    expect(listed((await card({ chats: CHATS })).html)).toEqual([
      ["Room 6", "Room 5", "Room 4", "Room 3", "Room 2"], ["Show all 6", "Show hidden and archived"]
    ]);
  });

  it("show all six, with Show fewer, once asked", async () => {
    expect(listed((await card({ chats: CHATS }, (setup) => { setup.allChatsShown = true; })).html)).toEqual([
      ["Room 6", "Room 5", "Room 4", "Room 3", "Room 2", "Room 1"], ["Show fewer", "Show hidden and archived"]
    ]);
  });
});

describe("a bot's routines on its card", () => {
  const routine = (id, extra) => ({ id, name: `Routine ${id}`, schedule: "Every Monday", enabled: true, botId: "7", chatId: "55", chatTitle: "Kitchen reno", madeBy: "3", canResume: false, ...extra });

  it("can't be resumed here when paused and someone else's, and say why", async () => {
    api.routinesOf = async () => ({ routines: [routine("1", { enabled: false }), routine("2", { enabled: false, canResume: true })] });
    const { html, drawn } = await card();
    // Each switch's tooltip says why it's held (MercbotRecurringTaskRow.vue), shown only when it is.
    const tips = drawn.filter((each) => each.name === "VTooltip" && each.props.text !== undefined && each.props.location === "top");
    expect([
      elements(html, /role="switch"/u).map((each) => [each["aria-label"], each["aria-disabled"]]),
      tips.map((each) => [each.props.text, each.props.disabled])
    ]).toEqual([
      [["Resume “Routine 1”", "true"], ["Resume “Routine 2”", undefined]],
      [["Only the person who set it up can resume it.", false], ["", true]]
    ]);
  });

  it("link to all the bot's recurring tasks, opened in Settings for this bot", async () => {
    api.routinesOf = async () => ({ routines: [routine("1")] });
    const { html, told } = await card({}, (setup) => setup.openRecurringTasks());
    expect([wordsIn(html, /data-recurring-tasks/u), told]).toEqual([
      ["All of Chef's recurring tasks, with what they cost →"], [{ section: "recurring-tasks", bot: "7" }]
    ]);
  });
});
