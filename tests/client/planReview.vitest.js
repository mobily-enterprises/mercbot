import { describe, expect, it, vi } from "vitest";
import { useBotPlan } from "../../src/components/mercbot/useBotPlan.js";
import { buttonNamed, rendered } from "./ssrRendered.js";

// Add bots' Suggested bots (D-109): a library bot's Read it all reads its whole template, and Hide it pressed before it arrives
// keeps it hidden. The templates route is a stand-in whose answer the test releases; the home's apps' route one that
// answers as each test sets it (`apps.answer`).
const read = vi.hoisted(() => ({ answer: null, refuse: null, asked: 0 }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { template: () => new Promise((resolve, reject) => { read.asked += 1; read.answer = resolve; read.refuse = reject; }) }
}));
const apps = vi.hoisted(() => ({ answer: async () => ({ templates: [], canManage: false }) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: () => apps.answer() } }));
// The suggest route (botsApi.suggestBots) answers `suggest.plan`; no template is written here (draftTemplate answers none).
const suggest = vi.hoisted(() => ({ plan: null }));
vi.mock("../../src/components/mercbot/botsApi.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, botsApi: { ...actual.botsApi, suggestBots: async () => ({ plan: suggest.plan }), draftTemplate: async () => ({}) } };
});
const { default: MercbotPlanReview } = await import("../../src/components/mercbot/MercbotPlanReview.vue");
/** The skeleton's bones, in order, each named by its type (Vuetify's v-skeleton-loader__<type>). */
const bones = (html) => [...html.matchAll(/v-skeleton-loader__bone v-skeleton-loader__([\w-]+)/gu)].map(([, type]) => type);

/** A page's words as read, its apostrophes unescaped. */
const wordsOf = (text) => text.replaceAll("&#39;", "'");
const CHEF = { key: "library:chef", library: "chef", name: "Chef", tag: "Cooking", description: "Plans the meals.", shape: "cloud", color: "#FD690F", inHome: false };

/** The plan as Add bots has it once `bot` (Chef), a library bot, was suggested. */
async function suggested(bot = CHEF) {
  suggest.plan = { bots: [bot], covered: [] };
  const planner = useBotPlan();
  await planner.suggest("meals for the week");
  return planner;
}

describe("a library bot's View", () => {
  it("stays hidden when Hide is pressed before its template arrives", async () => {
    let shown = "unread";
    await rendered(MercbotPlanReview, { planner: await suggested() }, async (setup) => {
      const viewing = setup.view(CHEF);
      await setup.view(CHEF);
      read.answer({ slug: "chef", name: "Chef", instructions: "Plan the meals." });
      await viewing;
      shown = setup.viewing[CHEF.key];
    });
    expect(shown).toBeUndefined();
  });
});

// A library bot's View on its way: the template's place holds the shape of its words, never a blank.
describe("a library bot's View, loading", () => {
  it("holds the template's shape with a skeleton while it loads", async () => {
    // Its template never comes: the render doesn't wait for it.
    const { html } = await rendered(MercbotPlanReview, { planner: await suggested() }, (setup) => {
      setup.view(CHEF);
    });
    const loading = /<div class="mb-ctemp__loading"[^>]*>[\s\S]*?<\/div>/u.exec(html)?.[0] ?? "";
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toContain('aria-label="Loading Chef"');
    expect(bones(html)).toEqual(["paragraph", "text", "text", "text"]);
  });
});

// One name for reading a suggested bot's whole template: a library bot's is Read it all, as a new bot's is.
describe("a library bot's whole template", () => {
  it("opens with Read it all, as a new bot's does", async () => {
    const { html } = await rendered(MercbotPlanReview, { planner: await suggested() });
    const link = /<button type="button" class="mb-plan__link"[^>]*aria-expanded="false"[^>]*>([^<]*)<\/button>/u.exec(html)?.[1]?.trim();
    expect(link).toBe("Read it all");
  });
});

// Quality pass: a template that couldn't be read says so with Try again, which reads it again at one press, never a
// "Hide it" for nothing shown.
describe("a library bot's whole template that couldn't be read", () => {
  it("offers Try again, which reads it again at one press and shows it", async () => {
    read.asked = 0;
    const seen = [];
    const { html } = await rendered(MercbotPlanReview, { planner: await suggested() }, async (setup) => {
      const first = setup.view(CHEF);
      read.refuse(Object.assign(new TypeError("Failed to fetch"), { status: 0 }));
      await first;
      seen.push(setup.viewing[CHEF.key]);
      const again = setup.view(CHEF);
      read.answer({ slug: "chef", name: "Chef", instructions: "Plan the meals." });
      await again;
    });
    expect([seen, read.asked, Boolean(buttonNamed(html, "Hide it"))]).toEqual([[{ failed: "It couldn't be loaded. Couldn't reach Mercbot. Check your connection and try again." }], 2, true]);
  });

  it("names its button Try again, not Hide it, while it couldn't be read", async () => {
    const { html } = await rendered(MercbotPlanReview, { planner: await suggested() }, async (setup) => {
      const first = setup.view(CHEF);
      read.refuse(new TypeError("Failed to fetch"));
      await first;
    });
    const link = buttonNamed(html, "Try again");
    expect([link?.["aria-expanded"], Boolean(buttonNamed(html, "Hide it")), html.includes("It couldn't be loaded.")]).toEqual(["false", false, true]);
  });

  it("says the server's own words when it refuses it", async () => {
    const { text } = await rendered(MercbotPlanReview, { planner: await suggested() }, async (setup) => {
      const first = setup.view(CHEF);
      read.refuse(Object.assign(new Error("Chef isn't in Mercbot's library any more."), { status: 404 }));
      await first;
    });
    expect(wordsOf(text)).toContain("Try again Chef isn't in Mercbot's library any more.");
    expect(text).not.toContain("It couldn't be loaded.");
  });
});

// A library bot that works with an app, when the home's apps couldn't be read: the failure is said where the offer to set
// the app up would be, with Try again, which reads them again; never the offer silently missing.
describe("a library bot's app when the home's apps couldn't be read", () => {
  const PLANNER = { ...CHEF, appTemplate: "meals" };
  const OFFER = "Also set up its Meals app, ready to use";
  const DOWN = Object.assign(new Error("Mercbot couldn't reach BotApps just now."), { status: 503, code: "apps.unreachable" });

  it("says why where the offer would be, with Try again", async () => {
    apps.answer = async () => { throw DOWN; };
    const { text } = await rendered(MercbotPlanReview, { planner: await suggested(PLANNER) }, (setup) => setup.loadApps());
    expect([wordsOf(text).includes("Mercbot couldn't reach BotApps just now. Try again"), text.includes(OFFER)]).toEqual([true, false]);
  });

  it("offers the app once Try again reads them", async () => {
    apps.answer = async () => { throw DOWN; };
    const { text } = await rendered(MercbotPlanReview, { planner: await suggested(PLANNER) }, async (setup) => {
      await setup.loadApps();
      apps.answer = async () => ({ templates: [{ key: "meals", name: "Meals", inHome: null }], canManage: true });
      await setup.loadApps();
    });
    expect([wordsOf(text).includes("couldn't reach BotApps"), text.includes(OFFER)]).toEqual([false, true]);
  });
});
