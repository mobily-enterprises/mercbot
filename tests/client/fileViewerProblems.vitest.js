import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { buttonNamed, rendered, textOf } from "./ssrRendered.js";

// The file viewer (MercbotFileViewer.vue) when a file's preview can't be shown: the server's own sentence when it refused
// with one (a kind of file it has no preview for), with no Try again, which can't help; plain words when the server
// failed out of sight or nothing answered, never "Internal server error.", with Try again, which reads the file again.
// The preview route is a stand-in `fetch` answering as each test says.
vi.mock("../../src/components/mercbot/useViewerFocus.js", () => ({ useViewerFocus: () => {} }));
// Edit on computer's request, a stand-in that fails with `failure`.
const opening = vi.hoisted(() => ({ failure: null }));
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  openOnComputer: async () => { throw opening.failure; }
}));
const { default: MercbotFileViewer } = await import("../../src/components/mercbot/MercbotFileViewer.vue");

const PROPS = { chatId: "5", file: { path: "/files/chat/report.pdf", name: "report.pdf" } };
const answering = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => setCurrentHome("rossi"));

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
      .toEqual(["This file can't be shown right now. Something went wrong on Mercbot's side. Try again.", true]);
  });

  it("names the answer's reference when the server failed out of sight with one", async () => {
    expect(await problemShown(answering(500, { error: "Internal server error.", code: "internal_server_error", details: { ref: "A7K2" } })))
      .toEqual(["This file can't be shown right now. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2.", true]);
  });

  it("says it can't be shown right now, with Try again, when nothing answered", async () => {
    expect(await problemShown(async () => { throw new TypeError("Failed to fetch"); })).toEqual(["This file can't be shown right now. Couldn't reach Mercbot. Check your connection and try again.", true]);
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

// The person, 18 Dec: Edit on computer failed with no way to try again but closing the file. A failure of the computer
// or its app says which step failed, beside the button, which becomes Try again; a refusal Try again can't help stays
// as it is.
describe("Edit on computer that didn't work", () => {
  /** What the viewer's bar says, and whether its button offers Try again, once Edit on computer failed with `failure`. */
  async function editFailed(failure) {
    opening.failure = failure;
    const { html } = await rendered(MercbotFileViewer, PROPS, (setup) => setup.edit());
    const bar = html.slice(html.indexOf("mb-viewer__bar"), html.indexOf("mb-viewer__body"));
    return [textOf(/<span class="mb-viewer__edit-problem"[^>]*>([\s\S]*?)<\/span>/u.exec(bar)?.[1] || ""), Boolean(buttonNamed(bar, "Try again"))];
  }

  it("says which step failed, with Try again, when the computer or its app failed", async () => {
    expect(await editFailed(Object.assign(new Error("The computer didn't start."), { status: 503, code: "computer_open_failed" })))
      .toEqual(["The computer didn't start.", true]);
  });

  it("says a refusal without Try again", async () => {
    expect(await editFailed(Object.assign(new Error("Pat has control of this chat's computer. Wait until they hand it back."), {
      status: 409, code: "computer_person_in_control"
    }))).toEqual(["Pat has control of this chat's computer. Wait until they hand it back.", false]);
  });
});
