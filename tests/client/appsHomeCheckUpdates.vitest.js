import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { createSSRApp, h, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";
import { elements } from "./ssrRendered.js";
import { promiseSteps } from "./settle.js";

// Check for updates (D-248): anyone in the home asks the BotApps repository again now; the list is read again so each
// app's Has updates shows at once, and the snackbar says what came of it. The apps routes are stand-ins.
const calls = vi.hoisted(() => ({ checksUpdates: true, checks: 0, lists: 0, answer: null, pending: null }));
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
    // Study has an update once the repository has been checked again.
    list: async () => (calls.lists += 1, {
      apps: [
        { id: "1", slug: "study", name: "Study", templateKey: "study", templateUpdate: calls.checks > 0 },
        { id: "2", slug: "mine", name: "Mine", templateKey: null }
      ],
      pins: [],
      builder: null,
      canManage: false,
      checksUpdates: calls.checksUpdates
    }),
    retiredViews: async () => ({ views: [], apps: [] }),
    checkUpdates: async () => {
      calls.checks += 1;
      if (calls.pending) await calls.pending;
      if (calls.answer instanceof Error) throw calls.answer;
      return calls.answer;
    }
  }
}));

const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");
async function mounted() {
  const page = bareMount(AppsHome);
  await promiseSteps();
  return page;
}

describe("Check for updates", () => {
  it("is offered where there is a BotApps repository to check, and not where there is none", async () => {
    calls.checksUpdates = false;
    const none = await mounted();
    expect(none.setup.canCheckUpdates).toBe(false);
    none.unmount();
    calls.checksUpdates = true;
    const named = await mounted();
    expect(named.setup.canCheckUpdates).toBe(true);
    named.unmount();
  });

  it("is not offered in a home with no app made from a template", async () => {
    const page = await mounted();
    page.setup.state.apps = page.setup.state.apps.filter((app) => app.templateKey === null);
    expect(page.setup.canCheckUpdates).toBe(false);
    page.unmount();
  });

  it("says Checking… while it runs, and a second press asks nothing more", async () => {
    const page = await mounted();
    let answer;
    calls.pending = new Promise((resolve) => (answer = resolve));
    Object.assign(calls, { checks: 0, answer: { checked: true, finished: true, updates: [] } });
    const first = page.setup.checkUpdates();
    await promiseSteps();
    const during = page.setup.checkLabel;
    await page.setup.checkUpdates();
    answer();
    await first;
    expect([during, calls.checks, page.setup.checkLabel]).toEqual(["Checking…", 1, "Check for updates"]);
    calls.pending = null;
    page.unmount();
  });

  it("names the apps with an update, and reads the list again so their Has updates shows at once", async () => {
    const page = await mounted();
    Object.assign(calls, { checks: 0, answer: { checked: true, finished: true, updates: [{ slug: "study", name: "Study" }, { slug: "learn", name: "Learn" }] } });
    const lists = calls.lists;
    await page.setup.checkUpdates();
    expect(page.setup.snackbar.text).toBe("2 apps have updates: Study, Learn.");
    expect([calls.lists - lists, page.setup.state.apps[0].templateUpdate, page.setup.state.loading]).toEqual([1, true, false]);
    page.unmount();
  });

  it("says one app has an update in the singular", async () => {
    const page = await mounted();
    calls.answer = { checked: true, finished: true, updates: [{ slug: "study", name: "Study" }] };
    await page.setup.checkUpdates();
    expect(page.setup.snackbar.text).toBe("1 app has an update: Study.");
    page.unmount();
  });

  it("says everything is up to date when no app has an update", async () => {
    const page = await mounted();
    calls.answer = { checked: true, finished: true, updates: [] };
    await page.setup.checkUpdates();
    expect([page.setup.snackbar.text, page.setup.snackbar.color]).toEqual(["Everything is up to date.", undefined]);
    page.unmount();
  });

  it("says some apps are still being checked when the server answered before the repository did", async () => {
    const page = await mounted();
    calls.answer = { checked: true, finished: false, updates: [] };
    await page.setup.checkUpdates();
    expect(page.setup.snackbar.text).toBe("No updates yet. Some apps are still being checked: check again in a minute.");
    page.unmount();
  });

  it("names the updates found so far, and says some apps are still being checked", async () => {
    const page = await mounted();
    calls.answer = { checked: true, finished: false, updates: [{ slug: "study", name: "Study" }] };
    await page.setup.checkUpdates();
    expect(page.setup.snackbar.text).toBe("1 app has an update: Study. Some apps are still being checked.");
    page.unmount();
  });

  // The quality pass (2026-12-06): a repository that doesn't answer for an app is never "Everything is up to date".
  it("names the app the BotApps repository didn't answer for, never saying everything is up to date", async () => {
    const page = await mounted();
    calls.answer = { checked: true, finished: true, updates: [], unreached: [{ slug: "study", name: "Study" }] };
    await page.setup.checkUpdates();
    expect([page.setup.snackbar.text, page.setup.snackbar.color]).toEqual(["Study couldn't be checked: the BotApps repository didn't answer. Try again in a few minutes.", "error"]);
    page.unmount();
  });

  it("names the updates found, then counts the apps the repository didn't answer for", async () => {
    const page = await mounted();
    calls.answer = { checked: true, finished: true, updates: [{ slug: "study", name: "Study" }], unreached: [{ slug: "crm", name: "CRM" }, { slug: "learn", name: "Learn" }] };
    await page.setup.checkUpdates();
    expect(page.setup.snackbar.text).toBe("1 app has an update: Study. 2 apps couldn't be checked: the BotApps repository didn't answer. Try again in a few minutes.");
    page.unmount();
  });

  it("says there is nothing to check when this copy has no BotApps repository", async () => {
    const page = await mounted();
    calls.answer = { checked: false };
    await page.setup.checkUpdates();
    expect(page.setup.snackbar.text).toBe("There's nothing to check: these BotApps come with Mercbot and update with it.");
    page.unmount();
  });

  it("says why the check couldn't run, in the server's words", async () => {
    const page = await mounted();
    calls.answer = Object.assign(new Error("Too many requests. Try again in 21 seconds."), { status: 429 });
    await page.setup.checkUpdates();
    expect([page.setup.snackbar.text, page.setup.snackbar.color, page.setup.checkLabel]).toEqual(["Too many requests. Try again in 21 seconds.", "error", "Check for updates"]);
    calls.answer = null;
    page.unmount();
  });

  it("says the check couldn't run, never the words of a failure on the server's side", async () => {
    const page = await mounted();
    calls.answer = Object.assign(new Error("Server error"), { status: 500 });
    await page.setup.checkUpdates();
    expect([page.setup.snackbar.text, page.setup.snackbar.color, page.setup.checkLabel]).toEqual(["The check couldn't run. Something went wrong on Mercbot's side. Try again.", "error", "Check for updates"]);
    calls.answer = null;
    page.unmount();
  });
});

// The quality pass (2026-12-06): a grid of tiles has a menu button on each; each names its app, so a screen reader's
// list of buttons tells them apart ("App menu: Study"), as the tile's own words do.
describe("a tile's menu", () => {
  it("is named with its app", async () => {
    // The page registers v-pending for every screen (main.js); its server rendering adds nothing here.
    const app = createSSRApp({ render: () => h(AppsHome) });
    app.directive("pending", { getSSRProps: () => ({}) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({ async serverPrefetch() { if (this.$.type === AppsHome) await this.$.setupState.load(); } });
    const html = await renderToString(app);
    expect(elements(html, /aria-label="App menu/u).map((button) => button["aria-label"])).toEqual(["App menu: Study", "App menu: Mine"]);
  });
});
