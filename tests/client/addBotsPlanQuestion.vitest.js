import { describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// Add bots' Describe what you need (D-109) when the plan asks a question instead of suggesting bots (a request too short
// to plan from): the question shows above the box, Add bots stays on Describe what you need, and nothing is suggested.
// The plan comes from the real planner (useBotPlan.js) over a stand-in of the suggest route, answering as the stand-in
// model does for "a shop" (tools/standInModel.mjs); the parts with screens of their own render nothing, and the dialog
// renders in place, as it does once it's open in a browser.
const QUESTION = "What kind of work is it, and what takes up most of your time?";
const asked = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    homeTemplates: async () => ({ templates: [] }),
    suggestBots: async (request) => {
      asked.push(request);
      return { plan: { name: "New bots", summary: "", question: "What kind of work is it, and what takes up most of your time?", bots: [], covered: [] } };
    }
  }
}));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { template: () => new Promise(() => {}) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({ templates: [] }) } }));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/templates/TemplateAvatar.vue", () => none);
vi.mock("../../src/components/templates/TemplateBrowser.vue", () => none);
vi.mock("../../src/components/templates/TemplateContents.vue", () => none);
vi.mock("../../src/components/templates/TemplateTested.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPlanReview.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTeamScreen.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
const { default: MercbotNewBotDialog } = await import("../../src/components/mercbot/MercbotNewBotDialog.vue");

/** Add bots once "a shop" was suggested from: its title, the step it's on, and the Describe step's words. */
async function suggestedFromAShop() {
  asked.length = 0;
  const { html, setup } = await rendered(MercbotNewBotDialog, { modelValue: true }, (state) => state.suggest("a shop"));
  const describe = html.slice(html.indexOf('class="mb-describe"'), html.indexOf("</form>", html.indexOf('class="mb-describe"')));
  return { title: textOf(html.match(/<h2 class="mb-ctemp__title">([\s\S]*?)<\/h2>/u)?.[1]), step: setup.step, describe, html };
}

describe("a request too short to plan from", () => {
  it("is asked for once, with its words", async () => {
    await suggestedFromAShop();
    expect(asked).toEqual([{ describe: "a shop" }]);
  });

  it("gets the plan's question above the box, as a status", async () => {
    const { describe } = await suggestedFromAShop();
    const question = describe.match(/<p class="mb-describe__question" role="status">([\s\S]*?)<\/p>/u);
    expect([question?.[1], describe.indexOf(QUESTION) < describe.indexOf("<textarea")]).toEqual([QUESTION, true]);
  });

  it("leaves Add bots on Describe what you need, with nothing suggested", async () => {
    const { title, step, html } = await suggestedFromAShop();
    expect([title, step, html.includes("Suggested bots")]).toEqual(["Add bots", "start", false]);
  });
});
