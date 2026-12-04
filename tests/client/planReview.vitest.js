import { describe, expect, it, vi } from "vitest";
import { useBotPlan } from "../../src/components/mercbot/useBotPlan.js";
import { rendered } from "./ssrRendered.js";

// Add bots' Suggested bots (D-109): a library bot's Read it all reads its whole template, and Hide it pressed before it arrives
// keeps it hidden. The templates route is a stand-in whose answer the test releases.
const read = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { template: () => new Promise((resolve) => { read.answer = resolve; }) }
}));
const { default: MercbotPlanReview } = await import("../../src/components/mercbot/MercbotPlanReview.vue");

const CHEF = { key: "library:chef", library: "chef", name: "Chef", tag: "Cooking", description: "Plans the meals.", shape: "cloud", color: "#FD690F", inHome: false };

/** The plan as Add bots has it once Chef, a library bot, was suggested. */
async function suggested() {
  const planner = useBotPlan({ api: { suggestBots: async () => ({ plan: { bots: [CHEF], covered: [] } }), draftTemplate: async () => ({}) } });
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
    expect(loading).toContain("v-skeleton-loader");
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
