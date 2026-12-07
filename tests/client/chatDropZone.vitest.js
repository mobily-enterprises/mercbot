import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Files dragged over a chat (D-114, 2026-12-07): the chat shows its drop zone, "Drop to add to this chat", and says so
// to a screen reader; files dropped go through the composer's one attach function (useComposerFiles addFileList), the
// one the "+" button's Attach files uses; a chat that can't be written in (archived) says "You can't add files to this
// chat" and attaches nothing. The timeline and the attaching are stand-ins that note what they're given.
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ setup: () => () => render("div") }) };
});
const attached = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/useComposerFiles.js", () => ({
  useComposerFiles: () => ({
    addFileList: async (files) => { attached.push(files.map((file) => file.name)); },
    addCopies: async () => {},
    remove: () => {},
    stopAll: () => {}
  })
}));
const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

const CHAT = { id: "9", kind: "private", title: "Kitchen", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna" }], bots: [] };
const PROPS = { chat: CHAT, messages: [], me: "1", columnWidth: 640, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {} };
const FILES = [new File(["a"], "plan.pdf"), new File(["b"], "list.txt")];

/** A drag event as the browser makes it, carrying files. */
function dragEvent(type, files = []) {
  const event = new Event(type, { cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files, dropEffect: "copy" } });
  return event;
}

/** The panel showing `chat` after `act`: its words, its drop zone's live line and what was attached. */
async function panelWith(chat, act) {
  attached.length = 0;
  const { html, text } = await rendered(MercbotChatPanel, { ...PROPS, chat }, act);
  const live = html.match(/<span class="mb-chat__drop-live"[^>]*>([^<]*)<\/span>/u)?.[1] ?? null;
  return { text, live, zone: /class="mb-drop[\s"]/u.test(html), attached: [...attached] };
}

describe("files dragged over a chat that takes them", () => {
  it("show the drop zone, which a screen reader hears", async () => {
    const seen = await panelWith(CHAT, (panel) => panel.dropEnter(dragEvent("dragenter")));
    expect([seen.zone, seen.text.includes("Drop to add to this chat"), seen.live]).toEqual([true, true, "Drop to add to this chat"]);
  });

  it("show no drop zone before a drag", async () => {
    const seen = await panelWith(CHAT, () => {});
    expect([seen.zone, seen.live]).toEqual([false, ""]);
  });

  it("go, when dropped, to the attach function the + button's Attach files uses", async () => {
    const seen = await panelWith(CHAT, async (panel) => {
      panel.dropEnter(dragEvent("dragenter"));
      panel.dropFiles(dragEvent("drop", FILES));
      await panel.filesChosen({ target: { files: [new File(["c"], "cat.png")], value: "C:\\fakepath\\cat.png" } });
    });
    expect([seen.attached, seen.zone]).toEqual([[["plan.pdf", "list.txt"], ["cat.png"]], false]);
  });
});

describe("files dragged over an archived chat", () => {
  it("show the zone saying they can't be added, and a drop attaches nothing", async () => {
    const seen = await panelWith({ ...CHAT, archivedAt: "2026-12-01T10:00:00.000Z" }, (panel) => {
      panel.dropEnter(dragEvent("dragenter"));
      panel.dropOver(dragEvent("dragover"));
    });
    const dropped = await panelWith({ ...CHAT, archivedAt: "2026-12-01T10:00:00.000Z" }, (panel) => {
      panel.dropEnter(dragEvent("dragenter"));
      panel.dropFiles(dragEvent("drop", FILES));
    });
    expect([seen.text.includes("You can't add files to this chat"), seen.live, dropped.attached]).toEqual([true, "You can't add files to this chat", []]);
  });
});
