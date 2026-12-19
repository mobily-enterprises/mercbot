import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// Update all (D-221): owners and admins update every app with an update at once; a forked app keeps its own Has
// updates, and one that couldn't be updated is named. The apps routes are stand-ins.
const calls = vi.hoisted(() => ({ canManage: true, updates: 0, results: [], rounds: null, tried: [], lists: 0 }));
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "home" }, query: {} }), useRouter: () => ({ replace: () => {}, push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back"), leave: () => {} }) }));
vi.mock("../../src/components/mercbot/shellPreferences.js", () => ({ shellPreferences: { appsIntroSeen: true } }));
vi.mock("../../src/theme/palettes.js", () => ({ APP_COLOURS: [{ value: "#1E5BD8", name: "Blue" }] }));
for (const part of ["AppIconPicker", "AppRenameDialog", "AppsActivity", "AppsLook", "AppsScripts", "AppsTemplates", "AppTile", "AppUpdateDialog"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    list: async () => (calls.lists += 1, {
      apps: [
        { id: "1", slug: "study", name: "Study", templateUpdate: true },
        { id: "2", slug: "mine", name: "Mine", templateUpdate: true, forked: true },
        { id: "3", slug: "shop", name: "Shop" }
      ],
      pins: [],
      builder: null,
      canManage: calls.canManage
    }),
    retiredViews: async () => ({ views: [], apps: [] }),
    updateAll: async (tried) => {
      calls.updates += 1;
      calls.tried.push(tried);
      const round = calls.rounds ? calls.rounds.shift() : { results: calls.results, remaining: 0 };
      if (round instanceof Error) throw round;
      return round;
    }
  }
}));

const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");
// The page tells the rest of the home its apps changed.
const changes = [];
stubGlobalForFile("window", { dispatchEvent: (event) => changes.push(event.type) });
// Each test starts with no update asked for and nothing told, whichever ran before it.
beforeEach(() => {
  Object.assign(calls, { canManage: true, updates: 0, results: [], rounds: null, tried: [], lists: 0 });
  changes.length = 0;
});

describe("Update all", () => {
  it("is offered to owners and admins only, while an app that isn't forked has an update", async () => {
    calls.canManage = false;
    const member = bareMount(AppsHome);
    await promiseSteps();
    expect(member.setup.canUpdateAll).toBe(false);
    member.unmount();
    calls.canManage = true;
    const owner = bareMount(AppsHome);
    await promiseSteps();
    expect(owner.setup.canUpdateAll).toBe(true);
    owner.setup.state.apps = owner.setup.state.apps.filter((app) => app.slug !== "study");
    expect(owner.setup.canUpdateAll).toBe(false);
    owner.unmount();
  });

  it("says how many apps were updated, and names each one that wasn't", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    calls.results = [{ slug: "study", name: "Study", updated: true }, { slug: "learn", name: "Learn", updated: false, failed: true }];
    await page.setup.updateAll();
    expect(calls.updates).toBe(1);
    expect(changes).toEqual(["mercbot:apps-changed"]);
    expect(page.setup.snackbar.text).toBe("1 app is on its new version. Not updated: Learn. Open each one's Has updates to see why.");
    calls.results = [{ slug: "study", name: "Study", updated: true }, { slug: "other", name: "Other", updated: true }];
    await page.setup.updateAll();
    expect(page.setup.snackbar.text).toBe("2 apps are on their new versions.");
    page.unmount();
  });

  // The server answers `{ updated: false }` alone for an app another update was taking at that moment (templateFollow.js
  // claim): it isn't one that failed.
  it("names only the apps whose update failed, not one another update was already taking", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    calls.results = [{ slug: "a", name: "A", updated: true }, { slug: "b", name: "B", updated: false, forked: false }];
    await page.setup.updateAll();
    expect([page.setup.snackbar.text, page.setup.snackbar.color, page.setup.snackbarTimeout]).toEqual(["1 app is on its new version.", undefined, 3000]);
    page.unmount();
  });

  it("says no app could be updated when each one failed, naming them", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    calls.results = [{ slug: "a", name: "A", updated: false, failed: true }, { slug: "b", name: "B", updated: false, problem: "It has its own changes." }];
    await page.setup.updateAll();
    expect([page.setup.snackbar.text, page.setup.snackbar.color]).toEqual(["No app could be updated: A, B. Open each one's Has updates to see why.", "error"]);
    // Names to read, and to go and open: it stays 10 seconds, where a confirmation goes after 3.
    expect(page.setup.snackbarTimeout).toBe(10000);
    page.unmount();
  });

  it("says every app is already on its newest version when none was left, and reads the list again", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    const lists = calls.lists;
    calls.results = [];
    await page.setup.updateAll();
    expect([page.setup.snackbar.text, calls.lists - lists]).toEqual(["Every app is already on its newest version.", 1]);
    page.unmount();
  });

  it("asks again while apps are left, telling the server which it has tried, then says what happened to all of them", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    Object.assign(calls, { tried: [], rounds: [
      { results: [{ slug: "a", name: "A", updated: true }, { slug: "b", name: "B", updated: false, failed: true }], remaining: 1 },
      { results: [{ slug: "c", name: "C", updated: true }], remaining: 0 }
    ] });
    await page.setup.updateAll();
    expect(calls.tried).toEqual([[], ["a", "b"]]);
    expect(page.setup.snackbar.text).toBe("2 apps are on their new versions. Not updated: B. Open each one's Has updates to see why.");
    calls.rounds = null;
    page.unmount();
  });

  it("says how many apps were updated when a later round fails, beside the server's own words, and shows them", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    calls.rounds = [
      { results: [{ slug: "a", name: "A", updated: true }, { slug: "b", name: "B", updated: true }], remaining: 1 },
      Object.assign(new Error("Too many requests. Try again in a minute."), { status: 429 })
    ];
    await page.setup.updateAll();
    expect(page.setup.snackbar.text).toBe("Too many requests. Try again in a minute. 2 apps were updated before it stopped: press Update all again for the rest.");
    expect(changes).toEqual(["mercbot:apps-changed"]);
    calls.rounds = null;
    page.unmount();
  });

  it("says the apps couldn't be updated, never the words of a failure on the server's side, beside how many were", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    calls.rounds = [
      { results: [{ slug: "a", name: "A", updated: true }, { slug: "b", name: "B", updated: true }], remaining: 1 },
      Object.assign(new Error("Server error"), { status: 500 })
    ];
    await page.setup.updateAll();
    expect([page.setup.snackbar.text, page.setup.snackbar.color]).toEqual([
      "The apps couldn't be updated. Something went wrong on Mercbot's side. Try again. 2 apps were updated before it stopped: press Update all again for the rest.",
      "error"
    ]);
    page.unmount();
  });
});
