import { describe, expect, it, vi } from "vitest";
import { failedCount, scriptCount } from "../../src/components/apps/scriptsList.js";
import { buttonNamed, rendered, textOf } from "./ssrRendered.js";

// The Scripts tab, one app at a time (the owner's phone test, 2026-12-07): each app is a button with its name and how
// many scripts it has, its scripts listed only once it is opened, as an expansion list (aria-expanded); an opened app
// keeps the way to open the app (D-202) and each script's key, kind and last run. An app whose scripts' last runs
// failed says how many on its button, closed or open, so a failing script is seen without opening every app. The scripts route is a stand-in, read
// before the tab renders.
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "AppsScripts" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
vi.mock("vue-router", () => ({ useRoute: () => ({ params: {}, path: "/" }), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    homeScripts: async () => ({
      scripts: [
        { id: 1, key: "budget_total", summary: "Adds up the month", kind: "function", app: { slug: "budget", name: "Budget" }, lastRun: null },
        { id: 2, key: "grade", summary: "Grades a score", kind: "function", app: { slug: "leads", name: "Leads" }, lastRun: null },
        { id: 3, key: "promote", summary: "Marks a lead as won", kind: "action", app: { slug: "leads", name: "Leads" }, lastRun: { ok: false, at: "2026-12-01T10:00:00Z" } },
        { id: 4, key: "top", summary: "The three best leads", kind: "source", app: { slug: "leads", name: "Leads" }, lastRun: { ok: false, at: "2026-12-01T10:00:00Z" } }
      ],
      webAccess: [],
      canManage: true
    })
  }
}));
const { default: AppsScripts } = await import("../../src/components/apps/AppsScripts.vue");

/** The tab once its list is in and `open` names the apps opened: its app buttons [words, aria-expanded] and its words. */
async function tab(open = []) {
  const { html, text } = await rendered(AppsScripts, {}, async (setup) => {
    await vi.waitFor(() => expect(setup.scripts).not.toBe(null));
    setup.open = open;
  });
  const apps = [...html.matchAll(/<button([^>]*class="v-expansion-panel-title[^"]*"[^>]*)>([\s\S]*?)<\/button>/gu)].map(([, attributes, inside]) => [textOf(inside), / aria-expanded="([^"]*)"/u.exec(attributes)?.[1]]);
  return { html, text, apps };
}
const SUMMARIES = ["Adds up the month", "Grades a score", "Marks a lead as won", "The three best leads"];

describe("the Scripts tab's apps", () => {
  it("counts an app's scripts in words", () => {
    expect([scriptCount(1), scriptCount(3)]).toEqual(["1 script", "3 scripts"]);
  });

  it("counts an app's scripts whose last run failed, a formula function's never", () => {
    const run = (kind, lastRun) => ({ kind, lastRun });
    expect([
      failedCount([run("job", null), run("job", { ok: true })]),
      failedCount([run("job", { ok: false }), run("function", { ok: false })]),
      failedCount([run("job", { ok: false }), run("action", { ok: false }), run("rule", { ok: true })])
    ]).toEqual([0, 1, 2]);
  });

  it("says on an app's button, closed and open, how many of its scripts' last runs failed", async () => {
    const failed = (apps) => apps.map(([words]) => [words, / · \d+ failed$/u.exec(words)?.[0] ?? null]);
    expect([failed((await tab()).apps), failed((await tab(["leads"])).apps)]).toEqual([
      [["Budget 1 script", null], ["Leads 3 scripts · 2 failed", " · 2 failed"]],
      [["Budget 1 script", null], ["Leads 3 scripts · 2 failed", " · 2 failed"]]
    ]);
  });

  it("draws the failed count in the error colour, its words read as part of the button's name", async () => {
    const { html } = await tab();
    expect(/<span class="apps-scripts__failed"[^>]*>([^<]*)<\/span>/u.exec(html)?.[1].trim()).toBe("· 2 failed");
  });

  it("lists each app as a closed button with its name and how many scripts it has, and no script", async () => {
    const { apps, text } = await tab();
    expect([apps, SUMMARIES.filter((summary) => text.includes(summary))]).toEqual([[["Budget 1 script", "false"], ["Leads 3 scripts · 2 failed", "false"]], []]);
  });

  it("lists exactly an opened app's scripts, its button saying it is open", async () => {
    const { apps, text } = await tab(["leads"]);
    expect([apps, SUMMARIES.filter((summary) => text.includes(summary))]).toEqual([[["Budget 1 script", "false"], ["Leads 3 scripts · 2 failed", "true"]], ["Grades a score", "Marks a lead as won", "The three best leads"]]);
  });

  it("keeps in an opened app the way to open the app, and each script's key, kind and last run", async () => {
    const { html } = await tab(["budget"]);
    const row = /<li class="apps-scripts__row"[^>]*>([\s\S]*?)<\/li>/u.exec(html)?.[1];
    expect([Boolean(buttonNamed(html, "Open Budget")), textOf(row)]).toEqual([true, "Adds up the month budget_total Formula function Runs in formulas"]);
  });
});
