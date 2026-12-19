import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { attributes, rendered } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// Sending from the chat panel's composer: a message waits for its files to be up, then goes as its words (mentions as
// markers), its quotes, each file's name, size, type, path and words, and the message it replies to, and the box is
// empty after. A reply's message reads its mentions as names, in the box and in what's sent. What another app shares
// into Mercbot (D-133) goes into the box. The panel's parts with screens of their
// own are stand-ins; a file attached here goes up through useComposerFiles, whose addFileList notes what it was given.
const none = vi.hoisted(() => ({ default: { render: () => null } }));
const attached = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageView.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotCallBar.vue", () => none);
vi.mock("../../src/components/files/MercbotPlacePicker.vue", () => none);
vi.mock("../../src/components/mercbot/useSelectionPill.js", async () => {
  const { ref } = await import("vue");
  return { useSelectionPill: () => ({ selectionPill: ref(null), addSelection: () => {} }) };
});
vi.mock("../../src/components/mercbot/useComposerFiles.js", async (importOriginal) => {
  const { useComposerFiles } = await importOriginal();
  return { useComposerFiles: (options) => ({ ...useComposerFiles(options), addFileList: async (files) => { attached.push(files); } }) };
});
// No page lays the panel out here: nothing it watches the size of ever changes.
stubGlobalForFile("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

const ANNA = { userId: "1", name: "Anna Rossi" };
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const CHAT = { id: "9", kind: "private", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [ANNA], bots: [CHEF] };
const POSTER = { id: "a", name: "poster.jpg", size: 510976, type: "image/jpeg", thumb: "blob:mercbot/1", path: "/files/chat/Uploads/poster.jpg", uploading: false, progress: 100 };
const LIST = { id: "b", name: "list.txt", size: 12, type: "text/plain", text: "flour, eggs", path: "/files/chat/Uploads/list.txt", uploading: false, progress: 100 };
const GOING = { id: "c", name: "plan.pdf", size: 4096, type: "application/pdf", uploading: true, progress: 40 };

/** The panel as the shell holds it, with `draft` written, what it sends and the drafts it writes kept. */
function panelProps(draft, sent, drafts) {
  return {
    chat: CHAT, draft, messages: [], me: "1", columnWidth: 640,
    loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {},
    onSend: (message) => sent.push(message),
    "onUpdate:draft": (value) => drafts.push(value)
  };
}

describe("a message with a file still going up", () => {
  it("has Send named for the wait, and unavailable", async () => {
    const { html } = await rendered(MercbotChatPanel, panelProps("See the plan", [], []), (panel) => { panel.attachments = [GOING]; });
    const send = html.match(/<button[^>]*aria-label="Send once the files are up"[^>]*>/u)?.[0];
    expect([send && "disabled" in attributes(send), html.includes("aria-label=\"Send message\"")]).toEqual([true, false]);
  });

  it("isn't sent when Send is pressed", async () => {
    const sent = [];
    const { drawn } = await renderedWithPresses(MercbotChatPanel, panelProps("See the plan", sent, []), { drive: (panel) => { panel.attachments = [GOING]; } });
    pressOf(drawn, "MercbotIconButton", "Send once the files are up")();
    expect(sent).toEqual([]);
  });
});

describe("a message sent", () => {
  /** Send pressed with the draft, a mention of Chef, a quote, two files that are up and a reply. */
  async function sendAll() {
    const sent = [];
    const drafts = [];
    const { setup, drawn } = await renderedWithPresses(MercbotChatPanel, panelProps("  @Chef look at these  ", sent, drafts), { drive: (panel) => {
      panel.tokens = [{ key: "bot-7", kind: "bot", id: "7", label: "Chef" }];
      panel.quotes = ["Tiles on Tuesday"];
      panel.attachments = [POSTER, LIST];
      panel.startReply({ id: "41", body: { text: "When do the tiles come?" } });
    } });
    pressOf(drawn, "MercbotIconButton", "Send message")();
    return { sent, drafts, setup };
  }

  it("goes as its words with mentions as markers, its quotes, its files' name, size, type, words and path, and the message it replies to", async () => {
    const { sent } = await sendAll();
    expect(sent).toEqual([{
      text: "<@bot:7> look at these",
      quotes: ["Tiles on Tuesday"],
      attachments: [
        { name: "poster.jpg", size: 510976, type: "image/jpeg", path: "/files/chat/Uploads/poster.jpg" },
        { name: "list.txt", size: 12, type: "text/plain", text: "flour, eggs", path: "/files/chat/Uploads/list.txt" }
      ],
      replyTo: { id: "41", text: "When do the tiles come?" }
    }]);
  });

  it("leaves the message box empty: no words, mentions, files, quotes or reply", async () => {
    const { drafts, setup } = await sendAll();
    expect([drafts, setup.tokens, setup.attachments, setup.quotes, setup.replyTarget]).toEqual([[""], [], [], [], null]);
  });
});

describe("a reply to a message that mentions people and bots", () => {
  it("shows and sends the message it replies to with its mentions as names, never their markers", async () => {
    const sent = [];
    const { html, drawn } = await renderedWithPresses(MercbotChatPanel, panelProps("Walnut", sent, []), { drive: (panel) => {
      panel.startReply({ id: "41", body: {
        text: "<@person:2> and <@bot:7>, oak or <@person:3>'s walnut?",
        mentions: [{ id: "7", name: "Chef" }],
        mentionedPeople: [{ id: "2", name: "Ben Rossi" }]
      } });
    } });
    pressOf(drawn, "MercbotIconButton", "Send message")();
    expect([html.match(/<span class="mb-composer__reply-text">([^<]*)<\/span>/u)?.[1], sent[0].replyTo])
      .toEqual(["@Ben Rossi and @Chef, oak or @someone's walnut?", { id: "41", text: "@Ben Rossi and @Chef, oak or @someone's walnut?" }]);
  });
});

describe("what another app shares into Mercbot", () => {
  /** The panel with `draft` written, given `shared`: the drafts it writes. */
  async function share(draft, shared) {
    const shell = reactive({ draft, drafts: [] });
    const mounted = bareMountChild(MercbotChatPanel, () => ({
      ...panelProps(shell.draft, [], shell.drafts),
      "onUpdate:draft": (value) => { shell.drafts.push(value); shell.draft = value; }
    }));
    await mounted.state().addShared(shared);
    await promiseSteps();
    mounted.unmount();
    return shell.drafts;
  }

  it("puts shared words on a line of their own after what's written", async () => {
    expect(await share("Hi ", { text: "https://example.com/tiles" })).toEqual(["Hi\nhttps://example.com/tiles"]);
  });

  it("puts shared words alone in an empty message box", async () => {
    expect(await share("  ", { text: "https://example.com/tiles" })).toEqual(["https://example.com/tiles"]);
  });

  it("attaches the files shared", async () => {
    attached.length = 0;
    const photo = { name: "tiles.jpg", size: 2048, type: "image/jpeg" };
    expect([await share("", { files: [photo] }), attached]).toEqual([[], [[photo]]]);
  });
});
