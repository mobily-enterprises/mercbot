import { afterEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// The chat list is answered a page at a time (packages/bots chatRepository.js ofPerson), archived chats left out: the
// page reads every page, following each `next`, so the sidebar and the store's mergeChats always have the whole list of
// chats in use, with when its read began (`startedAt`, on the page's own clock) and the first page's count of archived
// chats. The archived chats are read a page at a time when shown, or found by title. The route is a stand-in that
// answers three pages and records each call; each page takes 10 ms on that clock.
const calls = vi.hoisted(() => []);
const clock = vi.hoisted(() => ({ now: 500 }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url) {
      calls.push(url);
      clock.now += 10;
      const address = new URL(url, "http://localhost");
      if (address.searchParams.get("archived") === "only") return { chats: [{ id: "8" }], next: "8", archivedCount: 12 };
      const after = address.searchParams.get("after");
      const pages = { "": ["1", "2"], c1: ["3", "4"], c2: ["5"] };
      const next = { "": "c1", c1: "c2", c2: null }[after || ""];
      return { chats: pages[after || ""].map((id) => ({ id })), sections: [{ id: "9", name: "Work" }], next, ...(after ? {} : { archivedCount: 12 }) };
    }
  })
}));

afterEach(() => {
  vi.restoreAllMocks();
  calls.length = 0;
});

describe("the chat list", () => {
  it("is read page by page until the last, with the same choices on every page, when its first page was asked for and its archived count", async () => {
    setCurrentHome("rossi");
    vi.spyOn(performance, "now").mockImplementation(() => clock.now);
    const listed = await chatsApi.list({ hidden: true });
    expect(listed.chats.map((chat) => chat.id)).toEqual(["1", "2", "3", "4", "5"]);
    expect(listed.sections).toEqual([{ id: "9", name: "Work" }]);
    expect(listed.archivedCount).toBe(12);
    expect(listed.startedAt, "before the first page, not after the last").toBe(500);
    expect(calls).toEqual([
      "/api/w/rossi/chats?hidden=1",
      "/api/w/rossi/chats?hidden=1&after=c1",
      "/api/w/rossi/chats?hidden=1&after=c2"
    ]);
  });

  it("asks for archived chats one page at a time, by title or among some chats", async () => {
    setCurrentHome("rossi");
    expect(await chatsApi.archived()).toEqual({ chats: [{ id: "8" }], next: "8", archivedCount: 12 });
    await chatsApi.archived({ after: "8" });
    await chatsApi.archived({ q: "bud get" });
    await chatsApi.archived({ ids: ["3", "9"] });
    expect(calls).toEqual([
      "/api/w/rossi/chats?archived=only",
      "/api/w/rossi/chats?archived=only&after=8",
      "/api/w/rossi/chats?archived=only&q=bud+get",
      "/api/w/rossi/chats?archived=only&ids=3%2C9"
    ]);
  });
});
