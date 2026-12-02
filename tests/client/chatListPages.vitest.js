import { afterEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// The chat list is answered a page at a time (packages/bots chatRepository.js ofPerson): the page reads every page,
// following each `next`, so the sidebar and the store's mergeChats always have the whole list, with when its read began
// (`startedAt`, on the page's own clock). The route is a stand-in that answers three pages and records each call; each
// page takes 10 ms on that clock.
const calls = vi.hoisted(() => []);
const clock = vi.hoisted(() => ({ now: 500 }));
vi.mock("@jskit-ai/http-runtime/client", () => ({
  createHttpClient: () => ({
    async request(url) {
      calls.push(url);
      clock.now += 10;
      const after = new URL(url, "http://localhost").searchParams.get("after");
      const pages = { "": ["1", "2"], c1: ["3", "4"], c2: ["5"] };
      const next = { "": "c1", c1: "c2", c2: null }[after || ""];
      return { chats: pages[after || ""].map((id) => ({ id })), sections: [{ id: "9", name: "Work" }], next };
    }
  })
}));

afterEach(() => vi.restoreAllMocks());

describe("the chat list", () => {
  it("is read page by page until the last, with the same choices on every page, and when its first page was asked for", async () => {
    setCurrentHome("rossi");
    vi.spyOn(performance, "now").mockImplementation(() => clock.now);
    const listed = await chatsApi.list({ hidden: true, archived: true });
    expect(listed.chats.map((chat) => chat.id)).toEqual(["1", "2", "3", "4", "5"]);
    expect(listed.sections).toEqual([{ id: "9", name: "Work" }]);
    expect(listed.startedAt, "before the first page, not after the last").toBe(500);
    expect(calls).toEqual([
      "/api/w/rossi/chats?hidden=1&archived=1",
      "/api/w/rossi/chats?hidden=1&archived=1&after=c1",
      "/api/w/rossi/chats?hidden=1&archived=1&after=c2"
    ]);
  });
});
