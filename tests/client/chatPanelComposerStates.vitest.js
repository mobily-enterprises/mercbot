import { describe, expect, it, vi } from "vitest";
import { attributes, rendered, wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// The chat panel's composer and what sits over it, as the person sees them: the box's placeholder by what's in it, the +
// menu's Teach and Discuss by the chat's bots, the find bar's count, the mic's error, the pill that quotes a selection,
// the quote and reply tokens taken away, and an archived chat's banner in its place. The panel's parts with screens of their own are stand-ins; the + menu is
// drawn in place, as it is once open; the page's selection is a stand-in.
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageView.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotCallBar.vue", () => none);
vi.mock("../../src/components/files/MercbotPlacePicker.vue", () => none);
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h } = await import("vue");
  return { VMenu: defineComponent({ name: "VMenu", setup: (_props, { slots }) => () => h("div", { class: "v-menu" }, [slots.activator?.({ props: {} }), slots.default?.()]) }) };
});

const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

const ANNA = { userId: "1", name: "Anna Rossi" };
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const SHOPPER = { chatBotId: "80", botId: "8", name: "Shopper", color: "#2E7D32", shape: "storm", archived: false };
const room = (bots) => ({
  id: "9", kind: "private", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null,
  visiting: false, madeBy: "1", people: [ANNA], bots
});
const UP = { id: "a", name: "plan.pdf", size: 4096, type: "application/pdf", path: "/files/chat/Uploads/plan.pdf", uploading: false, progress: 100 };
const props = ({ chat = room([CHEF]), findOpen = false, me = "1" } = {}) => ({
  chat, findOpen, draft: "", messages: [], me, columnWidth: 640,
  loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {}
});

/** The panel's HTML once `drive` has set its state. */
const panelHtml = async (drive, options) => (await rendered(MercbotChatPanel, props(options), drive)).html;
const placeholder = (html) => attributes(html.match(/<textarea[^>]*aria-label="Message Kitchen reno"[^>]*>/u)[0]).placeholder;

describe("the message box's placeholder", () => {
  it("says it's listening while the person dictates", async () => {
    expect(placeholder(await panelHtml((panel) => { panel.dictating = true; }))).toBe("Listening…");
  });

  it("asks for the reply while the person replies to a message", async () => {
    expect(placeholder(await panelHtml((panel) => panel.startReply({ id: "41", body: { text: "When do the tiles come?" } })))).toBe("Write your reply");
  });

  it("offers a note, or none, with a file attached", async () => {
    expect(placeholder(await panelHtml((panel) => { panel.attachments = [UP]; }))).toBe("Add a note, or just send");
  });
});

describe("the message box's + menu", () => {
  const items = async (chat) => wordsIn(await panelHtml(() => {}, { chat }), /class="mb-composer__menu-text"/u);

  it("offers to teach the bot a task in a chat with one bot, and no discussion", async () => {
    expect(await items(room([CHEF]))).toEqual(["Attach files", "Add from files…", "Teach Chef a task"]);
  });

  it("offers a discussion in a chat with two bots, and no teaching", async () => {
    expect(await items(room([CHEF, SHOPPER]))).toEqual(["Attach files", "Add from files…", "Discuss with the bots"]);
  });

  it("counts no archived bot: two bots, one archived, is a chat with one bot to teach", async () => {
    expect(await items(room([CHEF, { ...SHOPPER, archived: true }]))).toEqual(["Attach files", "Add from files…", "Teach Chef a task"]);
  });
});

describe("find in chat's count", () => {
  it("reads 0/0 when the words match nothing", async () => {
    const html = await panelHtml((panel) => { panel.findQuery = "zebra"; }, { findOpen: true });
    expect(wordsIn(html, /class="mb-find__count"/u)).toEqual(["0/0"]);
  });

  it("is empty with no words to find", async () => {
    expect(wordsIn(await panelHtml(() => {}, { findOpen: true }), /class="mb-find__count"/u)).toEqual([""]);
  });
});

describe("the mic's error", () => {
  it("says Mercbot can't hear the person, why, and what to check, read out at once", async () => {
    const html = await panelHtml((panel) => { panel.micError = "the mic is blocked for this site"; });
    expect(wordsIn(html, /class="mb-mic-error" role="alert"/u)).toEqual([
      "Mercbot can't hear you: the mic is blocked for this site Make sure a mic is plugged in and that this site is allowed to use it. Dismiss"
    ]);
  });

  it("goes when dismissed", async () => {
    const { setup, drawn } = await renderedWithPresses(MercbotChatPanel, props(), { drive: (panel) => { panel.micError = "the mic is blocked for this site"; } });
    pressOf(drawn, "MercbotPill", "Dismiss")();
    expect(setup.micError).toBe(null);
  });
});

describe("quoting text selected in the chat", () => {
  it("shows Add to chat, with its keys, where the selection pill stands", async () => {
    const html = await panelHtml((panel) => { panel.selectionPill = { top: 166, left: 60 }; });
    const pill = html.match(/<div class="mb-selection-pill"[^>]*>/u)?.[0];
    expect([wordsIn(html, /class="mb-selection-pill"/u), attributes(pill).style]).toEqual([["Add to chat Ctrl L"], "top:166px;left:60px;"]);
  });

  it("puts the selected words in the message box as a quote", async () => {
    const selection = { toString: () => "Tiles on Tuesday", rangeCount: 1, anchorNode: "a message's words", getRangeAt: () => ({ getClientRects: () => [{ top: 0, left: 0 }] }), removeAllRanges() {} };
    vi.stubGlobal("window", { getSelection: () => selection });
    const html = await panelHtml((panel) => {
      panel.column = { contains: (node) => node === "a message's words" };
      panel.addSelection();
    });
    expect(wordsIn(html, /class="mb-quote-token__text"/u)).toEqual(["“Tiles on Tuesday”"]);
  });

  it("takes only the quote whose cross is pressed away", async () => {
    const html = await panelHtml((panel) => {
      panel.quotes = ["Tiles on Tuesday", "Grout in grey"];
      panel.removeQuote(0);
    });
    expect(wordsIn(html, /class="mb-quote-token__text"/u)).toEqual(["“Grout in grey”"]);
  });

  it("stops replying when Stop replying is pressed", async () => {
    const replying = await panelHtml((panel) => panel.startReply({ id: "41", body: { text: "When do the tiles come?" } }));
    const stopped = await panelHtml((panel) => {
      panel.startReply({ id: "41", body: { text: "When do the tiles come?" } });
      panel.stopReplying();
    });
    expect([wordsIn(replying, /class="mb-composer__reply"/u), wordsIn(stopped, /class="mb-composer__reply"/u)]).toEqual([["When do the tiles come?"], []]);
  });
});

// A private room is never archived now, only hidden (plan 5.1), but one archived before still unarchives: its banner
// offers Unarchive to whoever may unarchive it, though no one may archive it.
describe("an archived private room's banner", () => {
  const archived = { ...room([CHEF]), archivedAt: "2026-11-02T10:00:00Z" };
  const actions = async (me) => wordsIn(await panelHtml(() => {}, { chat: archived, me }), /class="mb-chat-banner__action"/u);

  it("offers Unarchive to its maker", async () => {
    expect(await actions("1")).toEqual(["Unarchive"]);
  });

  it("offers no Unarchive to someone else in it", async () => {
    expect(await actions("2")).toEqual([]);
  });
});
