import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// BotApp Center's Scripts tab (D-35) when its list doesn't load: it says so in the server's words, with Try again, rather
// than a skeleton that never ends, and Try again lists the scripts. The scripts route answers only when the test says.
const calls = vi.hoisted(() => ({ reads: [] }));
vi.mock("vue-router", () => ({ useRoute: () => ({ params: {}, path: "/" }), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    homeScripts: () => new Promise((resolve, reject) => calls.reads.push({
      answer: () => resolve({ scripts: [{ id: 1, key: "grade", summary: "Grades a lead", kind: "function", app: { slug: "leads", name: "Leads" }, lastRun: null }], webAccess: [], canManage: true }),
      // A refusal Mercbot names, as the client gets one: its words and its own code (a 5xx without one keeps the tab's own).
      fail: () => reject(Object.assign(new Error("The scripts are out of reach."), { status: 503, code: "apps.unreachable" }))
    }))
  }
}));

const { default: AppsScripts } = await import("../../src/components/apps/AppsScripts.vue");

describe("the Scripts tab when its list doesn't load", () => {
  it("says why in the server's words, and Try again lists the scripts", async () => {
    calls.reads.length = 0;
    const tab = bareMount(AppsScripts);
    await promiseSteps();
    calls.reads[0].fail();
    await promiseSteps();
    expect([tab.setup.problem, tab.setup.scripts]).toEqual(["The scripts are out of reach.", null]);

    // Try again (the alert's button runs load).
    const again = tab.setup.load();
    expect(tab.setup.problem, "the problem goes while it asks again").toBe("");
    calls.reads[1].answer();
    await again;
    expect([tab.setup.problem, tab.setup.groups.map((group) => [group.app.name, group.scripts.map((script) => script.key)])]).toEqual(["", [["Leads", ["grade"]]]]);
    tab.unmount();
  });
});
