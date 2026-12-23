import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// What people do with a view (D-55, D-62, D-66): its versions, a page at a time, one restored once the person agrees,
// its bot asked, and the view retired, each saying so when it failed. The views routes are stand-ins: what they answer is set per test, and
// what they were asked is noted; the chat a bot is asked in is a stand-in noting where it would open.
const server = vi.hoisted(() => ({ asked: [], pages: null, restore: null, retire: null, chats: [] }));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askInChat: async (_router, where) => server.chats.push(where) }));
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    versions: async (slug, before) => {
      server.asked.push(["versions", slug, before]);
      return server.pages(before);
    },
    restore: async (slug, id) => {
      server.asked.push(["restore", slug, id]);
      return server.restore();
    },
    retireView: async (slug) => {
      server.asked.push(["retire", slug]);
      return server.retire();
    }
  }
}));
const { default: ViewActions } = await import("../../src/components/apps/ViewActions.vue");

const LOADED = { app: { slug: "weekly", name: "Weekly sales" }, bot: { id: "b7", name: "Ledger" } };
const version = (id, number, live = false) => ({ id, number, live, summary: "", by: null, publishedAt: "2026-12-01T10:00:00.000Z" });
const failed = () => { throw Object.assign(new Error("Request failed with status 502."), { status: 502 }); };
// The view's versions, newest first, two a page: v3 and v2, then v1.
const twoPages = (before) => (before ? { versions: [version("v1", 1)], more: false } : { versions: [version("v3", 3, true), version("v2", 2)], more: true });

/** The view's actions as `given` sets its routes, what they told their page noted. */
function actions(given = {}) {
  Object.assign(server, { asked: [], pages: twoPages, restore: () => ({}), retire: () => ({}), chats: [] }, given);
  const told = [];
  const mounted = bareMount(ViewActions, { loaded: LOADED, onRestored: (result) => told.push(["restored", result]), onRetired: () => told.push(["retired"]) });
  return { setup: mounted.setup, told, unmount: mounted.unmount };
}

describe("a view's versions", () => {
  it("say they couldn't load when the server failed", async () => {
    const view = actions({ pages: failed });
    await view.setup.openVersions();
    expect([view.setup.problem.open, view.setup.problem.text, view.setup.versions]).toEqual([true, "The versions couldn't load. Something went wrong on Mercbot's side. Try again.", null]);
    view.unmount();
  });

  it("show the older ones after the last one listed", async () => {
    const view = actions();
    await view.setup.openVersions();
    await view.setup.olderVersions();
    expect([server.asked, view.setup.versions.map((each) => each.id), view.setup.moreVersions]).toEqual([
      [["versions", "weekly", undefined], ["versions", "weekly", "v2"]],
      ["v3", "v2", "v1"],
      false
    ]);
    view.unmount();
  });

  it("say the older ones couldn't load, keeping those listed", async () => {
    const view = actions();
    await view.setup.openVersions();
    server.pages = failed;
    await view.setup.olderVersions();
    expect([view.setup.problem.text, view.setup.versions.map((each) => each.id), view.setup.moreVersions]).toEqual(["The versions couldn't load. Something went wrong on Mercbot's side. Try again.", ["v3", "v2"], true]);
    view.unmount();
  });
});

describe("a view's version restored", () => {
  it("asks first, restoring nothing until the person agrees", async () => {
    const view = actions();
    await view.setup.openVersions();
    view.setup.askRestore(view.setup.versions[1]);
    expect([view.setup.confirmRestore.number, server.asked.map(([what]) => what), view.told]).toEqual([2, ["versions"], []]);
    view.unmount();
  });

  it("closes the question and the versions once agreed, and tells the page the new version", async () => {
    const view = actions({ restore: () => ({ versionId: "v4", number: 4 }) });
    await view.setup.openVersions();
    view.setup.askRestore(view.setup.versions[1]);
    await view.setup.restore();
    expect([server.asked.at(-1), view.setup.confirmRestore, view.setup.versions, view.told])
      .toEqual([["restore", "weekly", "v2"], null, null, [["restored", { versionId: "v4", number: 4 }]]]);
    view.unmount();
  });

  it("restores once, Restore pressed twice while it restores", async () => {
    const answers = [];
    const view = actions({ restore: () => new Promise((resolve) => { answers.push(resolve); }) });
    await view.setup.openVersions();
    view.setup.askRestore(view.setup.versions[1]);
    const first = view.setup.restore();
    view.setup.restore();
    for (const answer of answers) answer({ versionId: "v4", number: 4 });
    await first;
    expect([server.asked.filter(([what]) => what === "restore"), view.told]).toEqual([[["restore", "weekly", "v2"]], [["restored", { versionId: "v4", number: 4 }]]]);
    view.unmount();
  });

  it("says it couldn't be restored when the server failed, the versions still open", async () => {
    const view = actions({ restore: failed });
    await view.setup.openVersions();
    view.setup.askRestore(view.setup.versions[1]);
    await view.setup.restore();
    expect([view.setup.problem.text, view.setup.confirmRestore, view.setup.versions.map((each) => each.id), view.told])
      .toEqual(["That version couldn't be restored. Something went wrong on Mercbot's side. Try again.", null, ["v3", "v2"], []]);
    view.unmount();
  });
});

describe("a view retired", () => {
  it("says it couldn't be retired when the server failed, and the page isn't told it was", async () => {
    const view = actions({ retire: failed });
    await view.setup.retire();
    expect([view.setup.problem.open, view.setup.problem.text, view.told]).toEqual([true, "The view couldn't be retired. Something went wrong on Mercbot's side. Try again.", []]);
    view.unmount();
  });
});

describe("a view's Ask", () => {
  it("opens its bot's chat with the start of a question about the view", async () => {
    const view = actions();
    view.setup.ask();
    expect(server.chats).toEqual([{ chat: "/w/home/", botId: "b7", line: "About the view \"Weekly sales\" (weekly): " }]);
    view.unmount();
  });
});
