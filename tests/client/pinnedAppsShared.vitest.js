import { effectScope } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePinnedApps } from "../../src/components/apps/usePinnedApps.js";
import { nextTurn } from "./settle.js";

// The home's apps for the sidebar (D-35, D-147): its Apps section and its BotApp Center row read them as the sidebar
// opens, and again when the home's apps change. Opening the home cold read GET …/apps twice, one read for each; parts
// that ask at the same moment now share one read, and a read asked for later (after a change) is a read of its own. The
// apps routes are a stand-in counting the reads.
const calls = vi.hoisted(() => ({ lists: 0, down: false }));
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "casa" }, path: "/w/casa" }), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/casa${path}` }) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    list: async () => {
      calls.lists += 1;
      if (calls.down) throw Object.assign(new Error("Only the home's members can see its apps."), { status: 403 });
      return { apps: [{ id: "1", slug: "shop", name: "Shop" }], pins: ["1"] };
    }
  }
}));

const listeners = new Set();

describe("the sidebar's reads of the home's apps", () => {
  beforeEach(() => {
    listeners.clear();
    vi.stubGlobal("window", {
      addEventListener: (name, listener) => name === "mercbot:apps-changed" && listeners.add(listener),
      removeEventListener: (name, listener) => listeners.delete(listener)
    });
    calls.lists = 0;
    calls.down = false;
  });

  it("is one read for the parts that ask as the sidebar opens, each showing its answer", async () => {
    const [section, row] = effectScope().run(() => [usePinnedApps({ appChats: () => [] }), usePinnedApps({ appChats: () => [] })]);
    await nextTurn();
    expect(calls.lists).toBe(1);
    expect([section.pinned.value.map((app) => app.slug), row.pinned.value.map((app) => app.slug)]).toEqual([["shop"], ["shop"]]);
  });

  it("is one read again when the home's apps change, and a read of its own for each later change", async () => {
    effectScope().run(() => [usePinnedApps({ appChats: () => [] }), usePinnedApps({ appChats: () => [] })]);
    await nextTurn();
    for (const listener of listeners) listener();
    await nextTurn();
    expect(calls.lists).toBe(2);
    for (const listener of listeners) listener();
    await nextTurn();
    expect(calls.lists).toBe(3);
  });

  it("says the home's apps couldn't load in the server's words, keeping what it showed, and reads them on Try again", async () => {
    const section = effectScope().run(() => usePinnedApps({ appChats: () => [] }));
    await nextTurn();
    calls.down = true;
    for (const listener of listeners) listener();
    await nextTurn();
    const failed = [section.problem.value, section.pinned.value.map((app) => app.slug)];
    calls.down = false;
    await section.retry();
    expect([failed, [section.problem.value, section.pinned.value.map((app) => app.slug)]]).toEqual([
      ["Only the home's members can see its apps.", ["shop"]],
      ["", ["shop"]]
    ]);
  });
});
