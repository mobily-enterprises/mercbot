import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Mercbot taking the person to an app (go_to's app target, useOpenTarget.js): that one app is asked for by its slug
// (GET /apps/:slug), never the home's whole list, and opened the one way an app opens; an app the home hasn't (404, or
// an answer for an id rather than that slug) is said in words. The apps' read is a stand-in that notes each call.
const reads = { get: [], list: 0, answer: null };
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    get: async (slug) => { reads.get.push(slug); return reads.answer(); },
    list: async () => { reads.list += 1; return { apps: [{ id: "4", slug: "garden", name: "Garden" }] }; }
  }
}));
const { useOpenTarget } = await import("../../src/components/mercbot/useOpenTarget.js");

/** The shell around useOpenTarget, answering `answer` to GET /apps/:slug; `opened` and `failures` note what it did. */
async function openAppNamed(slug, answer) {
  Object.assign(reads, { get: [], list: 0, answer });
  const opened = [];
  const failures = [];
  const { setup, unmount } = bareMount({
    setup: () => useOpenTarget({
      amazing: ref(false),
      ways: {},
      openBotApp: (app) => { opened.push(app); },
      reportFailure: (words) => { failures.push(words); },
      currentChatId: () => "88",
      chats: ref([]),
      me: ref("1"),
      team: { botById: () => null, people: ref([]) },
      homes: ref([]),
      messagesByChat: ref({}),
      draft: ref(""),
      announceMove: () => {}
    }),
    render: () => null
  });
  await setup.open({ target: "app", params: { slug } });
  await vi.waitFor(() => { if (!opened.length && !failures.length) throw new Error("not yet"); });
  unmount();
  return { gets: reads.get, lists: reads.list, opened, failures };
}

const notFound = () => Promise.reject(Object.assign(new Error("Not found"), { status: 404 }));

describe("go_to opening an app", () => {
  it("asks for that one app by its slug, never the home's list, and opens the app it answers", async () => {
    const app = { id: "4", slug: "garden", name: "Garden" };
    expect(await openAppNamed("garden", async () => ({ app, definition: {} }))).toEqual({ gets: ["garden"], lists: 0, opened: [app], failures: [] });
  });

  it("says the app isn't in this home when the home hasn't it", async () => {
    expect(await openAppNamed("garden", notFound)).toEqual({ gets: ["garden"], lists: 0, opened: [], failures: ["That app isn't in this home any more."] });
  });

  it("says the same when the answer is another app, found by an id", async () => {
    const other = async () => ({ app: { id: "4", slug: "orchard", name: "Orchard" } });
    expect(await openAppNamed("4", other)).toEqual({ gets: ["4"], lists: 0, opened: [], failures: ["That app isn't in this home any more."] });
  });
});
