import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { attributes, rendered } from "./ssrRendered.js";

// A file attached in the message box, before it's sent (D-114, 2026-12-07; the owner: "The attachment needs to be
// clickable to see a preview."): its card is a button, "Preview <name>", an image's showing its thumbnail, which opens
// the file in the viewer sent files and Home files open in (MercbotFileViewer.vue), from the chat's folder once it's
// up; its cross, a button of its own beside it, only takes it away. The timeline is a stand-in.
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ setup: () => () => render("div") }) };
});
const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

const CHAT = { id: "9", kind: "private", title: "Kitchen", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna" }], bots: [{ botId: "4", name: "Chef" }] };
const PROPS = { chat: CHAT, messages: [], me: "1", columnWidth: 640, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {} };
const POSTER = { id: "a", name: "WoDC7 Freo poster - for sharing.jpg", size: 510976, type: "image/jpeg", thumb: "blob:mercbot/1", path: "/files/chat/Uploads/WoDC7 Freo poster - for sharing.jpg", uploading: false, progress: 100 };
const NOTES = { id: "b", name: "notes.zip", size: 2048, type: "application/zip", path: "/files/chat/Uploads/notes.zip", uploading: false, progress: 100 };
const GOING = { id: "c", name: "plan.pdf", size: 4096, type: "application/pdf", uploading: true, progress: 40 };

beforeEach(() => setCurrentHome("rossi"));

/** The panel with `files` in its message box after `act`: its HTML. */
async function boxWith(files, act = () => {}) {
  const { html } = await rendered(MercbotChatPanel, PROPS, async (panel) => {
    panel.attachments = files;
    await act(panel);
  });
  return html;
}
/** The opening tag of the button named `label`, as attributes, or null. */
const buttonLabelled = (html, label) => {
  const tag = html.match(new RegExp(`<button[^>]*aria-label="${label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}"[^>]*>`, "u"))?.[0];
  return tag ? attributes(tag) : null;
};

describe("a file attached in the message box", () => {
  it("is a button named Preview and its name, an image's showing its thumbnail, a file's its kind's icon", async () => {
    const html = await boxWith([POSTER, NOTES]);
    const poster = html.match(/<button[^>]*aria-label="Preview WoDC7 Freo poster - for sharing\.jpg"[^>]*>([\s\S]*?)<\/button>/u)?.[1] || "";
    const notes = html.match(/<button[^>]*aria-label="Preview notes\.zip"[^>]*>([\s\S]*?)<\/button>/u)?.[1] || "";
    expect([/<img[^>]*src="blob:mercbot\/1"/u.test(poster), /<img/u.test(notes), notes.includes("notes.zip")]).toEqual([true, false, true]);
  });

  it("has its cross as a button of its own beside it, named Remove and its name, never inside the preview's", async () => {
    const html = await boxWith([POSTER]);
    const preview = html.match(/<button[^>]*aria-label="Preview WoDC7[^"]*"[^>]*>([\s\S]*?)<\/button>/u)?.[1] || "";
    expect([Boolean(buttonLabelled(html, "Remove WoDC7 Freo poster - for sharing.jpg")), preview.includes("Remove")]).toEqual([true, false]);
  });

  it("opens in the file viewer from the chat's folder, named by the file", async () => {
    const html = await boxWith([POSTER, NOTES], (panel) => panel.previewAttachment(POSTER));
    const viewer = html.match(/<div[^>]*class="[^"]*mb-viewer\b[^"]*"[^>]*>/u)?.[0];
    // Its Download names the file in the chat's folder, and the chat.
    const download = html.match(/<a\b[^>]*aria-label="Download"[^>]*>/u)?.[0];
    expect([viewer && attributes(viewer).role, viewer && attributes(viewer)["aria-label"], download && attributes(download).href.replaceAll("&amp;", "&")]).toEqual([
      "dialog",
      "WoDC7 Freo poster - for sharing.jpg",
      "/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2FUploads%2FWoDC7%20Freo%20poster%20-%20for%20sharing.jpg&download=1&chat=9"
    ]);
  });

  it("waits to open until it's up: its button says so and is unavailable", async () => {
    const html = await boxWith([GOING], (panel) => panel.previewAttachment(GOING));
    const button = buttonLabelled(html, "Preview plan.pdf");
    expect([button?.["aria-disabled"], /mb-viewer\b/u.test(html)]).toEqual(["true", false]);
  });
});
