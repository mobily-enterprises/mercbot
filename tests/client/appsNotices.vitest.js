import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useChatEvents } from "../../src/components/mercbot/useChatEvents.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";
import { useArchivedChats } from "../../src/components/mercbot/useArchivedChats.js";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// The home's apps changed (D-35, 2026-12-07): someone installed, published, renamed, removed or brought back an app, or
// changed the home's pins, on any server. Every page open in the home hears it on its bot events (`apps`), and tells
// itself, so the sidebar reads the home's apps again (mercbot:apps-changed, usePinnedApps) and an open app that the news
// names takes its new version (mercbot:app-updated, `{ slug, liveVersionId }`). The routes are a stand-in that answers
// nothing; the page's window is a stand-in that notes what it was told.
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({ request: async () => ({ chats: [], sections: [], next: null }) })
}));
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref: vueRef } = await vi.importActual("vue");
  return { homeChanges: vueRef(0), useHomes: () => ({ current: vueRef(null), load: async () => {} }) };
});

stubGlobalForFile("EventSource", FakeEvents);
const told = [];
stubGlobalForFile("window", {
  dispatchEvent: (event) => told.push([event.type, event.detail ?? null]),
  addEventListener: () => {},
  removeEventListener: () => {}
});

/** A page of the home with its bot events open: the stream its news comes on. */
async function openPage() {
  const store = useChatMessages({ chats: ref([]), currentChatId: () => "" });
  useChatEvents({
    store,
    work: { chatFromServer: () => {}, replyNews: () => {} },
    team: { load: async () => {}, loadBots: async () => {}, loadPeople: async () => {}, dropBot: () => {} },
    onDropped: () => {},
    onComputer: () => {},
    onRooms: () => {},
    onRoom: () => {},
    archived: useArchivedChats({ store, count: 0 }),
    onConnected: () => {}
  });
  await streamsOpened();
  return FakeEvents.opened.at(-1);
}

beforeEach(() => {
  setCurrentHome("rossi");
  FakeEvents.opened.length = 0;
  told.length = 0;
});

describe("the home's news that its apps changed", () => {
  it("has the page read the home's apps again and tells an open app its new version when it names one", async () => {
    const stream = await openPage();
    await stream.send("apps", { slug: "notes", liveVersionId: "41" });
    expect(told).toEqual([["mercbot:apps-changed", null], ["mercbot:app-updated", { slug: "notes", liveVersionId: "41" }]]);
  });

  it("has the page read the home's apps again, and nothing more, when the home's pins changed", async () => {
    const stream = await openPage();
    await stream.send("apps", { slug: null, liveVersionId: null });
    expect(told).toEqual([["mercbot:apps-changed", null]]);
  });
});
