import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// A page's frame reads its address again when it's given another page or reloaded (MercbotPageView's reload): only the
// read begun last shows, so an earlier answer arriving after it never puts the page before back in the frame, nor its
// failure over the page shown. The page route is a stand-in whose answers the test lets arrive in any order.
const reads = vi.hoisted(() => ({ waiting: [] }));
vi.mock("../../src/components/mercbot/filesApi.js", () => ({
  pagesApi: {
    frame: () => new Promise((resolve, reject) => reads.waiting.push({ resolve, reject })),
    tick: async () => ({})
  }
}));
const { default: MercbotPageFrame } = await import("../../src/components/mercbot/MercbotPageFrame.vue");

const PROPS = { botId: "7", chatId: "9", path: "/files/chat/Pages/plan.html" };

// The tests have no DOM: the frame listens for its page's messages on a stand-in window.
beforeEach(() => vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} }));
afterEach(() => vi.unstubAllGlobals());

describe("a page's frame read again", () => {
  it("shows the address the read begun last answered, whatever order the answers come in", async () => {
    reads.waiting = [];
    const mounted = bareMount(MercbotPageFrame, PROPS);
    mounted.setup.load();
    const [first, second] = reads.waiting;
    second.resolve({ src: "https://pages.example/p/41?sig=new" });
    await nextTurn();
    first.resolve({ src: "https://pages.example/p/41?sig=old" });
    await nextTurn();
    expect(mounted.setup.src).toBe("https://pages.example/p/41?sig=new");
    mounted.unmount();
  });

  // Quality pass: why a page can't be shown is the server's refusal when it gave one, else plain words, never its bare
  // failure.
  it("says the server's refusal when it refused the page, that it's gone when it is, and plain words when the server failed", async () => {
    const said = [];
    for (const failure of [
      Object.assign(new Error("You can't open this chat's pages."), { status: 403, code: "chat_not_yours" }),
      Object.assign(new Error("Not found."), { status: 404 }),
      Object.assign(new Error("Internal server error."), { status: 500 })
    ]) {
      reads.waiting = [];
      const mounted = bareMount(MercbotPageFrame, PROPS);
      reads.waiting[0].reject(failure);
      await nextTurn();
      said.push(mounted.setup.problem);
      mounted.unmount();
    }
    expect(said).toEqual(["You can't open this chat's pages.", "This page isn't here any more.", "This page can't be shown right now."]);
  });

  it("keeps the page shown when an earlier read fails after it", async () => {
    reads.waiting = [];
    const mounted = bareMount(MercbotPageFrame, PROPS);
    mounted.setup.load();
    const [first, second] = reads.waiting;
    second.resolve({ src: "https://pages.example/p/41?sig=new" });
    await nextTurn();
    first.reject(Object.assign(new Error("gone"), { status: 404 }));
    await nextTurn();
    expect([mounted.setup.src, mounted.setup.problem]).toEqual(["https://pages.example/p/41?sig=new", ""]);
    mounted.unmount();
  });
});
