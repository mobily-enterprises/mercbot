import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";

// An app's chat news (D-147) as the person moves to another home: the page's one news stream is the home's, so the old
// home's closes and the new one's opens, its news heard there. The home the page is in and the browser's EventSource
// are stand-ins.
const home = vi.hoisted(() => ({ slug: "casa" }));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({ homePath: (path) => `/api/w/${home.slug}${path}` }));
const { followChatNews } = await import("../../src/components/apps/appBotChat.js");

afterEach(() => vi.unstubAllGlobals());

describe("an app's chat news after moving to another home", () => {
  it("closes the old home's stream and hears the new home's on a stream of its own", async () => {
    const closed = [];
    FakeEvents.opened.length = 0;
    vi.stubGlobal("EventSource", class extends FakeEvents {
      close() {
        closed.push(this.url);
      }
    });
    const stopOld = followChatNews(() => {});
    await streamsOpened();
    home.slug = "villa";
    const heard = [];
    const stopNew = followChatNews((chatId) => heard.push(chatId));
    await streamsOpened();
    expect([FakeEvents.opened.map((stream) => stream.url), closed]).toEqual([["/api/w/casa/bot-events", "/api/w/villa/bot-events"], ["/api/w/casa/bot-events"]]);
    await FakeEvents.opened[1].send("messages", { chatId: 8 });
    expect(heard).toEqual(["8"]);
    stopOld();
    stopNew();
  });
});
