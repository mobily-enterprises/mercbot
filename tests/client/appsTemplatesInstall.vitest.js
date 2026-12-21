import { describe, expect, it, vi } from "vitest";
import { buttonNamed, elements, rendered, shownChecks, wordsIn } from "./ssrRendered.js";

// Get BotApps (D-35, D-130, D-148, D-293): installing a template, what its notice says once its app opens (live when it
// was published at once, its draft when it wasn't), another copy of one the home has (sharing the first one's things or
// starting fresh), and the shared tables the home has or hasn't yet. The routes are stand-ins, read before the tab
// renders, as a browser shows them a moment after it opens: what the install answers is set per test, and what it was
// asked is noted, as are the notice left for the app and the app opened. The pin offer itself is
// appsTemplatesWords.vitest.js's; here it is answered Not now.
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "AppsTemplates" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const server = vi.hoisted(() => ({ templates: [], sharedTables: [], installs: [], installed: null, notices: [], opened: [] }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => (app, path) => server.opened.push([app.slug, path]) }));
vi.mock("../../src/components/apps/appEmbed.js", () => ({ leaveNotice: (slug, notice) => server.notices.push([slug, notice]) }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    templates: async () => ({ templates: server.templates, sharedTables: server.sharedTables, canManage: true }),
    installTemplate: async (key, sample, copy) => {
      server.installs.push([key, sample, copy]);
      return server.installed();
    }
  }
}));
const { default: AppsTemplates } = await import("../../src/components/apps/AppsTemplates.vue");

const template = (key, name, extra = {}) => ({ key, name, description: `${name} for the home`, icon: "apps", color: "#1E5BD8", audiences: ["family"], abilities: [], tables: ["things"], tableNames: ["Things"], screens: 2, ...extra });
const STOCK = template("stock", "Stock", { needs: "It works out what to reorder with AI: switch AI on for it in its details." });
// The install's answer, published at once (D-293) unless a test says otherwise.
const installedStock = (extra = {}) => () => ({ app: { id: "40", slug: "stock", name: "Stock" }, errors: [], skipped: 0, aiOn: false, bots: [], published: true, ...extra });

/** Get BotApps drawn once its templates are read and `steps` (its setup) ran: its words, its HTML, what it said. */
async function tab(given = {}, steps = () => {}) {
  Object.assign(server, { templates: [STOCK], sharedTables: [], installs: [], installed: installedStock(), notices: [], opened: [] }, given);
  const said = [];
  const { html, text } = await rendered(AppsTemplates, { onNotify: (words, colour) => said.push([words, colour]) }, async (setup) => {
    await setup.load();
    await steps(setup);
  });
  return { html, text, said };
}

/** Installs `installed` (with its sample records when `sample`), then answers its pin offer Not now, as the person would. */
const installThen = (installed, sample) => async (setup) => {
  await setup.install(installed, sample);
  await setup.answerPin(false);
};

describe("a template installed", () => {
  it("opens live, saying it's installed and ready, with what it needs", async () => {
    await tab({}, installThen(STOCK, false));
    expect([server.installs, server.notices, server.opened]).toEqual([
      [["stock", false, {}]],
      [["stock", { text: "Stock is installed and ready. It works out what to reorder with AI: switch AI on for it in its details." }]],
      [["stock", "/apps/stock"]]
    ]);
  });

  it("says AI is switched on for it, in place of what it needs, when the install switched it on", async () => {
    await tab({ installed: installedStock({ aiOn: true }) }, installThen(STOCK, false));
    expect(server.notices).toEqual([["stock", { text: "Stock is installed and ready. AI is switched on for it." }]]);
  });

  it("says its notices are switched on, in place of what it needs, when the install switched them on", async () => {
    await tab({ installed: installedStock({ noticesOn: true }) }, installThen(STOCK, false));
    expect(server.notices).toEqual([["stock", { text: "Stock is installed and ready. Its notices are switched on." }]]);
  });

  it("says AI and its notices are switched on for it when the install switched both on", async () => {
    await tab({ installed: installedStock({ aiOn: true, noticesOn: true }) }, installThen(STOCK, false));
    expect(server.notices).toEqual([["stock", { text: "Stock is installed and ready. AI and its notices are switched on for it." }]]);
  });

  it("says the one sample record that didn't fit the home's tables was left out", async () => {
    const plain = template("stock", "Stock");
    await tab({ installed: installedStock({ skipped: 1 }) }, installThen(plain, true));
    expect([server.installs, server.notices]).toEqual([
      [["stock", true, {}]],
      [["stock", { text: "Stock is installed and ready. 1 sample record didn't fit your existing tables and was left out." }]]
    ]);
  });

  it("says how many sample records didn't fit the home's tables and were left out", async () => {
    await tab({ installed: installedStock({ skipped: 3 }) }, installThen(template("stock", "Stock"), true));
    expect(server.notices).toEqual([["stock", { text: "Stock is installed and ready. 3 sample records didn't fit your existing tables and were left out." }]]);
  });

  it("says, in the error colour, that its draft needs the Builder when the draft has a problem, and opens its draft", async () => {
    const problem = { message: "Its Orders screen lists a field the table doesn't have." };
    await tab({ installed: installedStock({ errors: [problem], published: false }) }, installThen(STOCK, false));
    expect([server.notices, server.opened]).toEqual([
      [["stock", { text: "Stock was added, but its draft needs the Builder: Its Orders screen lists a field the table doesn't have.", color: "error" }]],
      [["stock", "/apps/stock?version=draft"]]
    ]);
  });

  it("says the template couldn't be installed, in the error colour, when the server failed, offering and opening nothing", async () => {
    let offered;
    const { said } = await tab({ installed: () => { throw Object.assign(new Error("Request failed with status 502."), { status: 502 }); } }, async (setup) => {
      await setup.install(STOCK, false);
      offered = setup.offered;
    });
    expect([said, offered, server.notices, server.opened]).toEqual([[["That ready-made app couldn't be installed. Something went wrong on Mercbot's side. Try again.", "error"]], null, [], []]);
  });

  it("says the server's own words, in the error colour, when it refused the install", async () => {
    const { said } = await tab({ installed: () => { throw Object.assign(new Error("Only the home's owners and admins can install a template."), { status: 403 }); } }, (setup) => setup.install(STOCK, false));
    expect(said).toEqual([["Only the home's owners and admins can install a template.", "error"]]);
  });
});

describe("another copy of a template the home has", () => {
  const DIARY = template("diary", "Diary", { inHome: "diary", fresh: false, share: true, things: ["entries"] });
  const LIBRARY = template("library", "Library", { inHome: "library", fresh: true, share: false, things: ["books", "loans"] });
  const COURSES = template("courses", "Courses", { inHome: "courses", fresh: true, share: true, things: ["courses", "lessons", "teachers", "rooms"] });
  /** The words of the copy's dialog for `copied`. */
  async function copy(copied) {
    const { html } = await tab({ templates: [copied] }, (setup) => setup.askCopy(copied));
    return wordsIn(html, /class="v-dialog"/u)[0];
  }

  it("is offered as Install another copy", async () => {
    const { html } = await tab({ templates: [DIARY] });
    expect(buttonNamed(html, "Install another copy")).not.toBe(null);
  });

  it("says it shows the same things as the first, when its things are shared", async () => {
    expect(await copy(DIARY)).toContain("You have Diary already. The new one will show the same things, since what Diary keeps is shared with your other apps. Cancel Add the copy");
  });

  it("is installed sharing the first one's things, when its things are shared", async () => {
    await tab({ templates: [DIARY] }, (setup) => {
      setup.askCopy(DIARY);
      setup.installCopy();
    });
    expect(server.installs).toEqual([["diary", false, { again: true, fresh: false }]]);
  });

  it("says it starts fresh with its own things, when it works on its own", async () => {
    expect(await copy(LIBRARY)).toContain("You have Library already. The new one starts fresh, with its own books and loans: Library does work on its own, and two apps sharing the same things would each do it.");
  });

  it("is installed fresh, when it works on its own", async () => {
    await tab({ templates: [LIBRARY] }, (setup) => {
      setup.askCopy(LIBRARY);
      setup.installCopy();
    });
    expect(server.installs).toEqual([["library", false, { again: true, fresh: true }]]);
  });

  it("asks how it should start, once, when it can do either", async () => {
    expect(await copy(COURSES)).toContain("You have Courses already. How should the new one start? Share with Courses Both show the same courses, lessons, teachers and more. Start fresh It keeps its own courses, lessons, teachers and more, separate from Courses. You choose once: this can't be changed later.");
  });

  it("is installed sharing the first one's things, when it can do either and Share is left chosen", async () => {
    await tab({ templates: [COURSES] }, (setup) => {
      setup.askCopy(COURSES);
      setup.installCopy();
    });
    expect(server.installs).toEqual([["courses", false, { again: true, fresh: false }]]);
  });

  it("is installed fresh, when it can do either and Start fresh is chosen", async () => {
    await tab({ templates: [COURSES] }, (setup) => {
      setup.askCopy(COURSES);
      setup.fresh = true;
      setup.installCopy();
    });
    expect(server.installs).toEqual([["courses", false, { again: true, fresh: true }]]);
  });
});

describe("the kind-of-use filter chips", () => {
  // Vuetify draws the chosen chip's filter check (the others' are hidden), and the theme draws none beside it.
  it("show the chosen one pressed, with one check", async () => {
    const { html } = await tab();
    expect([elements(html, /aria-pressed="true"/u).length, shownChecks(html)]).toEqual([1, 1]);
  });
});

describe("the shared tables", () => {
  const shared = (key, label, extra = {}) => ({ key, label, description: `${label} of the home.`, inHome: false, linksTo: [], ...extra });

  it("say one the home hasn't got is not added yet", async () => {
    const { html } = await tab({ sharedTables: [shared("places", "Places")] });
    expect(wordsIn(html, /data-shared-table="places"/u)).toEqual(["Places Not added yet Places of the home."]);
  });

  it("say what one extends: a row per record of it", async () => {
    const { html } = await tab({ sharedTables: [shared("health", "Health details", { extends: "Contacts", linksTo: ["Contacts"] })] });
    expect(wordsIn(html, /data-shared-table="health"/u)).toEqual(["Health details Not added yet Health details of the home. One row per record of Contacts."]);
  });

  it("say what one links to", async () => {
    const { html } = await tab({ sharedTables: [shared("events", "Events", { linksTo: ["Contacts", "Places"] })] });
    expect(wordsIn(html, /data-shared-table="events"/u)).toEqual(["Events Not added yet Events of the home. Links to Contacts, Places."]);
  });
});
