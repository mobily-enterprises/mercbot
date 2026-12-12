import { describe, expect, it, vi } from "vitest";
import { useBotPlan } from "../../src/components/mercbot/useBotPlan.js";
import { rendered } from "./ssrRendered.js";

// Add bots' Suggested bots (MercbotPlanReview.vue, D-109): a library bot that works with an app offers, to someone who may
// set apps up, to set that app up with it; Add N bots sets it up when the offer stays ticked, and leaves it out once it's
// unticked. The plan comes from the real planner (useBotPlan.js) over a stand-in of the suggest route; the home's apps'
// route is a stand-in listing the Meals app for an owner.
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { template: () => new Promise(() => {}) } }));
const MEALS = { key: "meals", name: "Meals", inHome: null };
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({ templates: [MEALS], canManage: true }) } }));
// The suggest route (botsApi.suggestBots) answers `suggest.plan`; no template is written here (draftTemplate answers none).
const suggest = vi.hoisted(() => ({ plan: null }));
vi.mock("../../src/components/mercbot/botsApi.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, botsApi: { ...actual.botsApi, suggestBots: async () => ({ plan: suggest.plan }), draftTemplate: async () => ({}) } };
});
const { default: MercbotPlanReview } = await import("../../src/components/mercbot/MercbotPlanReview.vue");

const PANTRY = { key: "library:pantry", library: "pantry", name: "Pantry", tag: "Meals", description: "Plans the week.", appTemplate: "meals", shape: "cloud", color: "#FD690F", inHome: false };

/** What Add N bots sends once the home's apps are read and `press` has done with the offers. */
async function added(press = () => {}) {
  suggest.plan = { bots: [PANTRY], covered: [] };
  const planner = useBotPlan();
  await planner.suggest("meals for the week");
  const sent = [];
  const { text } = await rendered(MercbotPlanReview, { planner, onAdd: (batch) => sent.push(batch) }, async (setup) => {
    await setup.loadApps();
    press(setup);
    setup.add();
  });
  return { sent, text };
}

describe("a library bot's app offer on Suggested bots", () => {
  it("left ticked, sets the app up with the bot", async () => {
    const { sent, text } = await added();
    expect(text).toContain("Also set up its Meals app, as a draft for you to review");
    expect(sent).toEqual([{ bots: [{ library: "pantry" }], apps: [MEALS] }]);
  });

  it("unticked, leaves the app out", async () => {
    const { sent } = await added((setup) => setup.tickApp(PANTRY.key));
    expect(sent).toEqual([{ bots: [{ library: "pantry" }], apps: [] }]);
  });

  it("ticked again, sets the app up again", async () => {
    const { sent } = await added((setup) => {
      setup.tickApp(PANTRY.key);
      setup.tickApp(PANTRY.key);
    });
    expect(sent).toEqual([{ bots: [{ library: "pantry" }], apps: [MEALS] }]);
  });
});
