import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// A file shown large, with Edit on computer, which opens it on its chat's computer (D-197): when the computer can't open
// it, the file stays shown and the computer's answer is said beside the button. Opening it on the computer is a
// stand-in that refuses.
// `refusal` is what opening it throws: by default the computer's refusal, as the HTTP client gives it.
const opening = vi.hoisted(() => ({ refusal: null }));
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  openOnComputer: async () => { throw opening.refusal || Object.assign(new Error("The computer is asleep."), { status: 409 }); }
}));
const { default: MercbotFileViewer } = await import("../../src/components/mercbot/MercbotFileViewer.vue");

/**
 * The viewer's HTML, its apostrophes as written, without scoped styles' marks; with `edit`, once Edit on computer was
 * pressed over the preview as it loaded (the page's own fetch runs in a browser only).
 */
async function viewer(props, { edit = false } = {}) {
  const pressEdit = async (setup) => {
    Object.assign(setup, { preview: { kind: "pages", pages: ["/p1.png"], more: false }, loading: false });
    await setup.edit();
  };
  return (await rendered(MercbotFileViewer, props, edit ? pressEdit : undefined)).html;
}

/** The viewer's bar, from its opening tag to the body's. */
const barOf = (html) => html.slice(html.lastIndexOf("<", html.indexOf("mb-viewer__bar")), html.lastIndexOf("<", html.indexOf("mb-viewer__body")));

// Each test starts with the computer's own refusal; one that fails on the way says so itself.
beforeEach(() => {
  opening.refusal = null;
});

describe("Edit on computer in the file viewer", () => {
  it("keeps the file shown and says why the computer couldn't open it, beside the button", async () => {
    const opened = [];
    const html = await viewer({ botId: "7", chatId: "5", file: { path: "/files/chat/report.pdf", name: "report.pdf" }, onOpened: (where) => opened.push(where) }, { edit: true });
    expect(opened).toEqual([]);
    expect(html, "the file is still shown").toContain("alt=\"Page 1\"");
    expect(html).not.toContain("mb-viewer__problem");
    const bar = barOf(html);
    expect(textOf(bar)).toBe("report.pdf The computer is asleep. Edit on computer");
  });

  it("says the computer couldn't open it, in Mercbot's words, when the request failed on the way", async () => {
    opening.refusal = Object.assign(new Error("Failed to fetch"), { status: 0 });
    const html = await viewer({ botId: "7", chatId: "5", file: { path: "/files/chat/report.pdf", name: "report.pdf" } }, { edit: true });
    const bar = barOf(html);
    expect(textOf(bar)).toBe("report.pdf The computer couldn't open it. Couldn't reach Mercbot. Check your connection and try again. Try again");
  });

  const offered = async (props) => (await viewer(props)).includes("Edit on computer");
  const file = (path) => ({ path, name: path.split("/").pop() });

  it("is offered in a chat for a file in its folder or the home's, whichever bot it came through", async () => {
    expect(await offered({ chatId: "5", file: file("/files/chat/report.pdf") }), "a chat's folder, no bot").toBe(true);
    expect(await offered({ botId: "7", chatId: "5", file: file("/files/shared/plan.docx") }), "the home's folder").toBe(true);
  });

  it("isn't offered for a file in a bot's own folder, which the chat's computer doesn't reach, or outside a chat", async () => {
    expect(await offered({ botId: "7", chatId: "5", file: file("/files/bot/notes.docx") }), "the bot's own folder").toBe(false);
    expect(await offered({ botId: "7", file: file("/files/chat/report.pdf") }), "outside a chat").toBe(false);
  });
});
