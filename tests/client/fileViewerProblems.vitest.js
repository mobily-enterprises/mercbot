import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { buttonNamed, rendered, textOf } from "./ssrRendered.js";

// The file viewer (MercbotFileViewer.vue) when a file's preview can't be shown: the server's own sentence when it refused
// with one (a kind of file it has no preview for), with no Try again, which can't help; plain words when the server
// failed out of sight or nothing answered, never "Internal server error.", with Try again, which reads the file again.
// The preview route is a stand-in `fetch` answering as each test says.
vi.mock("../../src/components/mercbot/useViewerFocus.js", () => ({ useViewerFocus: () => {} }));
const { default: MercbotFileViewer } = await import("../../src/components/mercbot/MercbotFileViewer.vue");

const PROPS = { chatId: "5", file: { path: "/files/chat/report.pdf", name: "report.pdf" } };
const answering = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => setCurrentHome("rossi"));
afterEach(() => vi.unstubAllGlobals());

/** The viewer's problem, in words, and whether it offers Try again, once its preview's read has answered. */
async function problemShown(fetchStandIn) {
  vi.stubGlobal("fetch", fetchStandIn);
  const { html } = await rendered(MercbotFileViewer, PROPS, (setup) => setup.load());
  return [textOf(/<div class="mb-viewer__problem"[\s\S]*?<p>([\s\S]*?)<\/p>/u.exec(html)?.[1] || ""), Boolean(buttonNamed(html, "Try again"))];
}

describe("a file the viewer can't show", () => {
  it("says the server's refusal, without Try again, when it has no preview for the file", async () => {
    expect(await problemShown(answering(415, { error: "There's no preview for this kind of file.", code: "files_preview_unsupported" })))
      .toEqual(["There's no preview for this kind of file.", false]);
  });

  it("says it can't be shown right now, with Try again, when the server failed out of sight, never its bare failure", async () => {
    expect(await problemShown(answering(500, { error: "Internal server error.", code: "internal_server_error" })))
      .toEqual(["This file can't be shown right now.", true]);
  });

  it("says it can't be shown right now, with Try again, when nothing answered", async () => {
    expect(await problemShown(async () => { throw new TypeError("Failed to fetch"); })).toEqual(["This file can't be shown right now.", true]);
  });
});

// A file with no preview (D-114, 2026-12-07: anything not a picture or a document opened from a chat's message box or a
// sent message) still says what it is: its name, its kind and size, and Download.
describe("a file the viewer has no preview for", () => {
  it("says its kind and size, with Download", async () => {
    vi.stubGlobal("fetch", answering(415, { error: "There's no preview for this kind of file.", code: "files_preview_unsupported" }));
    const file = { path: "/files/chat/Uploads/notes.zip", name: "notes.zip", size: 2048 };
    const { html, text } = await rendered(MercbotFileViewer, { chatId: "5", file }, (setup) => setup.load());
    const meta = textOf(/<p class="mb-viewer__meta"[^>]*>([\s\S]*?)<\/p>/u.exec(html)?.[1] || "");
    expect([text.includes("notes.zip"), meta, text.includes("Download notes.zip")]).toEqual([true, "ZIP · 2 KB", true]);
  });
});
