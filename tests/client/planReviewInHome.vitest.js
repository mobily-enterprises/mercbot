import { describe, expect, it, vi } from "vitest";
import { useBotPlan } from "../../src/components/mercbot/useBotPlan.js";
import { elements, rendered, wordsIn } from "./ssrRendered.js";

// Add bots' Suggested bots (MercbotPlanReview.vue, D-109) for a home that already has some of what it suggests: a library
// bot already in the home, or archived there, is shown unticked and can't be ticked, with a badge saying which; and the
// home's bots that already do a job are listed with why. The plan comes from the real planner (useBotPlan.js) over a
// stand-in of the suggest route; the templates' and apps' routes are stand-ins.
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { template: () => new Promise(() => {}) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({ templates: [], canManage: false }) } }));
// The suggest route (botsApi.suggestBots) answers `suggest.plan`; no template is written here (draftTemplate answers none).
const suggest = vi.hoisted(() => ({ plan: null }));
vi.mock("../../src/components/mercbot/botsApi.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, botsApi: { ...actual.botsApi, suggestBots: async () => ({ plan: suggest.plan }), draftTemplate: async () => ({}) } };
});
const { default: MercbotPlanReview } = await import("../../src/components/mercbot/MercbotPlanReview.vue");

const library = (slug, name, more = {}) => ({ key: `library:${slug}`, library: slug, name, tag: name, description: `${name}'s job.`, why: `${name} helps.`, shape: "cloud", color: "#FD690F", inHome: false, ...more });
const CHEF = library("chef", "Chef", { inHome: true });
const PANTRY = library("pantry", "Pantry", { inHome: true, archivedInHome: true });
const BAKER = library("baker", "Baker");

/** The list of the home's bots already doing a job, each entry as read. */
const doing = (html) => [...(/<ul class="mb-plan__covered">([\s\S]*?)<\/ul>/u.exec(html)?.[1] ?? "").matchAll(/<li>([\s\S]*?)<\/li>/gu)].map(([, entry]) => entry.replace(/<[^>]*>/gu, ""));

/** Suggested bots for `plan`, as Add bots shows them. */
async function review(plan) {
  suggest.plan = plan;
  const planner = useBotPlan();
  await planner.suggest("meals for the week");
  return rendered(MercbotPlanReview, { planner });
}

describe("a suggested library bot the home already has", () => {
  it("is unticked and can't be ticked, named as in this home, or archived in it", async () => {
    const { html } = await review({ bots: [CHEF, PANTRY, BAKER], covered: [] });
    const boxes = elements(html, /type="checkbox"/u).map((box) => [box["aria-label"], "disabled" in box, "checked" in box]);
    expect(boxes).toEqual([
      ["Chef, already in this home", true, false],
      ["Pantry, archived in this home", true, false],
      ["Add Baker", false, true]
    ]);
  });

  it("carries a badge: Already in this home, or Archived in this home", async () => {
    const { html } = await review({ bots: [CHEF, PANTRY, BAKER], covered: [] });
    expect(wordsIn(html, /class="mb-plan__badge"/u)).toEqual(["Already in this home", "Archived in this home"]);
  });

  it("shows no why and no Read it all", async () => {
    const { html } = await review({ bots: [CHEF, PANTRY, BAKER], covered: [] });
    expect([wordsIn(html, /class="mb-plan__why"/u), wordsIn(html, /class="mb-plan__link"/u)]).toEqual([["Why: Baker helps."], ["Read it all"]]);
  });

  it("isn't counted by Add N bots", async () => {
    const { text } = await review({ bots: [CHEF, PANTRY, BAKER], covered: [] });
    expect(text).toContain("Back Add 1 bot");
  });
});

describe("the home's bots that already do a job", () => {
  it("are listed under Already doing it in this home, each with why when the plan gives one", async () => {
    const { html } = await review({ bots: [BAKER], covered: [{ botId: "7", name: "Chef", why: "already plans meals" }, { botId: "8", name: "Otto" }] });
    expect(wordsIn(html, /class="mb-plan__group-name"/u)).toEqual(["From Mercbot's templates", "Already doing it in this home"]);
    expect(doing(html)).toEqual(["Chef: already plans meals", "Otto"]);
  });

  it("aren't listed when none does", async () => {
    const { html } = await review({ bots: [BAKER], covered: [] });
    expect([wordsIn(html, /class="mb-plan__group-name"/u), doing(html)]).toEqual([["From Mercbot's templates"], []]);
  });
});
