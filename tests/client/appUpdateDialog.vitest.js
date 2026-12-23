import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Has updates (D-162, D-169): an update that failed (its records couldn't come along, or it doesn't fit the home) changed
// nothing, and the app still follows its template, its update still there to take; the dialog shows the server's
// warning instead of closing, and opens the Builder's chat for the app, where the Builder has already taken it over.
// A fork's Explore the differences sends its complete request to the Builder in the app's chat, which comes to the front.
// The apps routes, the router and asking the Builder are stand-ins.
const api = vi.hoisted(() => ({ answer: null, pushed: [], asked: [], updates: 0 }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/casa${path}` }) }));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: async (to) => api.pushed.push(to) }) }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async (_router, where) => { api.asked.push(where); } }));
vi.mock("@/components/mercbot/homeApi.js", () => ({ homePath: (path) => path, requestInHome: async () => ({}) }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  ...(await original()),
  appsApi: {
    takeTemplateUpdate: async () => {
      api.updates += 1;
      return api.answer instanceof Error ? Promise.reject(api.answer) : api.answer;
    }
  }
}));
const { default: AppUpdateDialog } = await import("../../src/components/apps/AppUpdateDialog.vue");

/** The dialog for Orders, its setup run through `steps` (given its state and what it emitted) as it renders. */
async function dialog(steps) {
  const emitted = [];
  await rendered(AppUpdateDialog, {
    app: { slug: "orders", name: "Orders", forked: false },
    onUpdated: (message) => emitted.push(["updated", message]),
    onClose: () => emitted.push(["close"]),
    onFailed: (message) => emitted.push(["failed", message])
  }, (setup) => steps(setup, emitted));
  return emitted;
}

describe("an update that failed", () => {
  it("shows the warning and opens the Builder's chat where it took over", async () => {
    api.answer = { updated: false, failed: true, warning: "Orders's update couldn't bring your records along, so nothing changed.", builder: { id: "4", name: "Mercbot", chatId: "77" } };
    api.pushed = [];
    const seen = [];
    const emitted = await dialog(async (setup, sent) => {
      await setup.update();
      seen.push({ ...setup.failure }, [...sent]);
      setup.openBuilderChat();
    });
    expect(seen).toEqual([{ warning: api.answer.warning, chatId: "77" }, []]);
    expect(emitted).toEqual([["close"]]);
    expect(api.pushed).toEqual([{ path: "/w/casa/", query: { chat: "77" } }]);
  });

  it("closed, it tells the page the app is as it was, its update waiting in the Builder's chat", async () => {
    api.answer = { updated: false, failed: true, warning: "Nothing changed.", builder: { id: "4", name: "Mercbot", chatId: "77" } };
    const emitted = await dialog(async (setup) => {
      await setup.update();
      setup.closeFailure();
    });
    expect(emitted).toEqual([["updated", "Orders is as it was: its update is waiting for you in the Builder's chat."]]);
  });

  it("closed when the Builder couldn't be told, it tells the page the app is as it was, its update still there to take", async () => {
    api.answer = { updated: false, failed: true, warning: "Orders's update doesn't fit this home as it is, so nothing changed." };
    const emitted = await dialog(async (setup) => {
      await setup.update();
      setup.closeFailure();
    });
    expect(emitted).toEqual([["updated", "Orders is as it was, and its update is still there: ask the Builder to finish it, or press Update again later."]]);
  });

  it("an update that goes through still says so and closes", async () => {
    api.answer = { updated: true, forked: false };
    expect(await dialog((setup) => setup.update())).toEqual([["updated", "Orders is on its new version."]]);
  });
});

describe("Update pressed twice while it updates", () => {
  it("takes the update once", async () => {
    let answer = null;
    api.answer = new Promise((resolve) => { answer = resolve; });
    api.updates = 0;
    const emitted = await dialog(async (setup) => {
      const first = setup.update();
      setup.update();
      answer({ updated: true, forked: false });
      await first;
    });
    expect([api.updates, emitted]).toEqual([1, [["updated", "Orders is on its new version."]]]);
  });
});

describe("a fork's Explore the differences", () => {
  it("sends the Builder its complete request in the app's chat, and closes", async () => {
    api.asked = [];
    const emitted = await dialog((setup) => setup.explore());
    expect(api.asked).toEqual([{
      chat: "/w/casa/",
      appSlug: "orders",
      line: "Its template has an update. Before changing anything, compare this app with its template's latest version and explain what would change and how, including which of my changes would be kept. Don't apply it yet.",
      send: true
    }]);
    expect(emitted).toEqual([["close"]]);
  });
});

describe("an update the connection lost", () => {
  it("says it didn't go through in the page's words, never the transport's", async () => {
    const { buildNetworkError } = await import("@jskit-ai/http-runtime/client");
    api.answer = buildNetworkError(new TypeError("Failed to fetch"));
    expect(await dialog((setup) => setup.update())).toEqual([["failed", "The update didn't go through. Couldn't reach Mercbot. Check your connection and try again."]]);
  });
});

