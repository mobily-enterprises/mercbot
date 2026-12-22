import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { renderedWithPresses } from "./ssrPresses.js";

// Mercbot opening a card for the person when they ask (show_card, plan item 37): his line's Open chip, shown to the
// person who asked alone, and his nudge to their own pages open the card through the shell's own ways (openTarget.js):
// in amazing mode its cards, in Classic the nearest of Classic's own; an invitation's email is filled in and never sent;
// a page's Share or Versions opens on the page. A nudge opens the card at once, without a move to announce. The shell's
// ways are stand-ins that note each call; the timeline's block list and app cards are stand-ins.
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: () => false }) }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { OPEN_TARGET_KEY, actOnNudge, askedPagePanel, invitePrefill, openTarget, pagePanelAsked } = await import("../../src/components/mercbot/openTarget.js");
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

/** The shell's ways of opening things, each noting what it was asked: `calls` in order. */
function shellWays({ amazing = true, openId = "87" } = {}) {
  const calls = [];
  const note = (name) => (...args) => { calls.push([name, ...args]); };
  const names = ["selectChat", "showPage", "openApp", "openHome", "roomCard", "details", "putFiles", "botCard", "personCard", "member",
    "peopleCard", "invite", "settings", "accounts", "connectApps", "menu", "account", "appsHome", "search", "findCard", "setup"];
  return { calls, ways: { amazing, currentChatId: () => openId, ...Object.fromEntries(names.map((name) => [name, note(name)])) } };
}
const PAGE = { path: "chats/87/plan.html", botId: "7", chatId: "87" };

beforeEach(() => {
  setCurrentHome("rossi");
  invitePrefill.value = null;
  pagePanelAsked.value = null;
});

describe("show_card's cards in amazing mode", () => {
  it("opens each card the registry names through the shell's own", async () => {
    const { calls, ways } = shellWays();
    for (const open of [
      { target: "room", params: { chatId: "87" } },
      { target: "files", params: { chatId: "90" } },
      { target: "bot", params: { botId: "7" } },
      { target: "person", params: { userId: "2" } },
      { target: "people", params: {} },
      { target: "settings", params: { section: "vault" } },
      { target: "settings", params: {} },
      { target: "accounts", params: {} },
      { target: "homes", params: {} },
      { target: "apps", params: {} },
      { target: "find", params: { query: "tax" } },
      { target: "setup", params: {} }
    ]) expect(await openTarget(open, ways)).not.toBe(false);
    expect(calls).toEqual([
      ["roomCard"], ["putFiles", "90"], ["botCard", "7"], ["personCard", "2"], ["peopleCard"], ["settings", "vault"], ["settings", undefined],
      ["accounts"], ["menu"], ["appsHome"], ["findCard", "tax"], ["setup"]
    ]);
  });

  it("goes to another room before opening its card", async () => {
    const { calls, ways } = shellWays();
    await openTarget({ target: "room", params: { chatId: "90" } }, ways);
    expect(calls).toEqual([["selectChat", "90"], ["roomCard"]]);
  });

  it("opens the invitation card with its email filled in, sending nothing", () => {
    const { calls, ways } = shellWays();
    openTarget({ target: "invite", params: { email: "ugo@example.com" } }, ways);
    expect([calls, invitePrefill.value]).toEqual([[["invite"]], { email: "ugo@example.com" }]);
  });

  it("opens a page with its Share asked for, and with its Versions", () => {
    const { calls, ways } = shellWays();
    openTarget({ target: "page:share", params: PAGE }, ways);
    const share = askedPagePanel(pagePanelAsked.value, PAGE);
    openTarget({ target: "page:versions", params: PAGE }, ways);
    expect([calls, share, askedPagePanel(pagePanelAsked.value, PAGE)]).toEqual([[["showPage", PAGE], ["showPage", PAGE]], "share", "versions"]);
  });

  it("asks nothing of another page", () => {
    const { ways } = shellWays();
    openTarget({ target: "page:share", params: PAGE }, ways);
    expect(askedPagePanel(pagePanelAsked.value, { ...PAGE, path: "chats/87/other.html" })).toBe("");
  });
});

describe("show_card's cards in Classic", () => {
  it("opens the nearest of Classic's own: a member's card in Details, the chat's Details, Connect apps, Your account, Find anything, BotApp Center", async () => {
    const { calls, ways } = shellWays({ amazing: false });
    for (const open of [
      { target: "bot", params: { botId: "7" } },
      { target: "person", params: { userId: "2" } },
      { target: "room", params: { chatId: "87" } },
      { target: "accounts", params: {} },
      { target: "homes", params: {} },
      { target: "people", params: {} },
      { target: "setup", params: {} }
    ]) await openTarget(open, ways);
    expect(calls).toEqual([["member", "bot:7"], ["member", "person:2"], ["details"], ["connectApps"], ["account"], ["search", ""], ["appsHome"]]);
  });
});

describe("a show_card nudge", () => {
  it("opens the card at once on the page still in the chat, composer empty and unfocused", () => {
    const { calls, ways } = shellWays();
    const announce = vi.fn();
    const page = { amazing: true, currentChatId: () => "87", typing: () => false, open: (open) => openTarget(open, ways), announce, words: () => "" };
    expect(actOnNudge({ chatId: "87", open: { target: "bot", params: { botId: "7" } }, line: "line-1", homeId: "5" }, page)).toBe("opened");
    expect([calls, announce.mock.calls]).toEqual([[["botCard", "7"]], []]);
  });
});

describe("the Open chip on Mercbot's line", () => {
  const MERCBOT = { chatBotId: "70", botId: "7", name: "Mercbot", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
  const CHAT = {
    id: "87", kind: "room", title: "Launch", people: [{ userId: "1", name: "Anna Rossi" }, { userId: "2", name: "Ugo Bianchi" }], bots: [MERCBOT]
  };
  const SHOWN = {
    id: "11", kind: "event", role: "bot", authorUserId: null, authorBotId: "7", createdAt: "2026-12-21T05:58:00.000Z",
    body: { text: "Here's Penny's card.", detail: "Here's Penny's card.", open: { target: "bot", params: { botId: "9" } }, forUserId: "1", line: "line-1" }
  };
  const GO_IN = {
    id: "12", kind: "event", role: "bot", authorUserId: null, authorBotId: "7", createdAt: "2026-12-21T05:59:00.000Z",
    body: { text: "“Garden” is a public room you're not in", open: { target: "chat", params: { chatId: "95" }, label: "Go in" }, forUserId: "1", line: "line-2" }
  };

  it("shows to the person who asked, and opens the card when pressed", async () => {
    const opened = [];
    const { html, drawn } = await renderedWithPresses(MercbotTimeline, { me: "1", chat: CHAT, messages: [SHOWN, GO_IN] }, {
      provide: { [OPEN_TARGET_KEY]: { open: (open) => opened.push(open) } }
    });
    const chips = drawn.filter((each) => each.name === "MercbotOpenChip");
    for (const chip of chips) chip.setup.press();
    const shown = html.replace(/<!--.*?-->/gu, "");
    expect(shown).toMatch(/Here's Penny's card\.\s*<button type="button" class="mb-timeline__event-link mb-timeline__event-open">Open<\/button>/u);
    expect(shown).toMatch(/public room you're not in\s*<button type="button" class="mb-timeline__event-link mb-timeline__event-open">Go in<\/button>/u);
    expect(opened).toEqual([SHOWN.body.open, GO_IN.body.open]);
  });

  it("isn't shown to anyone else in the chat", async () => {
    const { html, drawn } = await renderedWithPresses(MercbotTimeline, { me: "2", chat: CHAT, messages: [SHOWN] });
    expect([html.includes("Here's Penny's card."), drawn.some((each) => each.name === "MercbotOpenChip")]).toEqual([true, false]);
  });
});
