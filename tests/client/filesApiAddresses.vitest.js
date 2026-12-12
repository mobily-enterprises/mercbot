import { beforeEach, describe, expect, it, vi } from "vitest";

// What the file browser's places and a page's versions ask the server for (filesApi.js): the server's routes read `q`
// and `chat` (files registerRoutes.js, the places), and `before` (pageRoutes.js, the versions), and the screens' tests
// stand in for filesApi, so these are the addresses themselves. The server is a stand-in that answers every read.
const asked = vi.hoisted(() => []);

beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    asked.push(String(url));
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }));
});

const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { filesApi, pagesApi } = await import("../../src/components/mercbot/filesApi.js");
setCurrentHome("you");

describe("the file browser's places", () => {
  it("asks for the newest places with nothing more, a search with `q`, and a chat the address names with `chat`", async () => {
    await filesApi.places();
    await filesApi.places("Garden plans");
    await filesApi.places("", "40");
    await filesApi.places("Garden", "40");
    expect(asked).toEqual([
      "/api/w/you/files/places",
      "/api/w/you/files/places?q=Garden+plans",
      "/api/w/you/files/places?chat=40",
      "/api/w/you/files/places?q=Garden&chat=40"
    ]);
  });
});

describe("a page's versions", () => {
  it("asks for the newest page, and the next one after the last version shown with `before`", async () => {
    await pagesApi.versions("2", "/files/bot/Pages/plan.html", null);
    await pagesApi.versions("2", "/files/chat/Pages/plan.html", "9", "v 5");
    expect(asked).toEqual([
      "/api/w/you/bots/2/pages/versions?path=%2Ffiles%2Fbot%2FPages%2Fplan.html",
      "/api/w/you/bots/2/pages/versions?path=%2Ffiles%2Fchat%2FPages%2Fplan.html&chat=9&before=v%205"
    ]);
  });
});
