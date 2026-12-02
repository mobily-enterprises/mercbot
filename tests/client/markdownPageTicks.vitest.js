import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// An old Markdown page's checklist (D-74): each tick is saved into the page. The save route is a stand-in that refuses,
// and the app's action feedback (a snackbar that doesn't move the page) records what it was told.
const reported = vi.hoisted(() => []);
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: (entry) => reported.push(entry) }) }));
vi.mock("../../src/components/mercbot/filesApi.js", () => ({
  previewUrl: () => "/preview",
  checkPageItem: async () => {
    throw Object.assign(new Error("Request failed with status 500."), { status: 500 });
  }
}));
const { default: MercbotMarkdownPage } = await import("../../src/components/mercbot/MercbotMarkdownPage.vue");

// The page's box, as the browser hands it to the change: a checkbox the person just ticked.
class Box {
  constructor() {
    this.checked = true;
    this.dataset = { line: "2" };
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("a checklist tick on an old Markdown page", () => {
  it("that the server refuses unticks and says the tick didn't save", async () => {
    vi.stubGlobal("HTMLInputElement", Box);
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ text: "- [ ] Milk" }) }));
    const page = bareMount(MercbotMarkdownPage, { botId: "1", path: "list.md" });
    const box = new Box();
    await page.setup.toggle({ target: box });
    expect(box.checked).toBe(false);
    expect(reported.map(({ message, intent, severity }) => ({ message, intent, severity }))).toEqual([
      { message: "That tick didn't save. Try again.", intent: "action-feedback", severity: "error" }
    ]);
    page.unmount();
  });
});
