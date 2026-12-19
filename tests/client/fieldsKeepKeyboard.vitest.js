import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { elements, rendered } from "./ssrRendered.js";

// A field whose Enter sends what's typed keeps the keyboard while that request runs: read-only, never disabled, so the
// focus stays in it rather than falling to the page (JSKIT's quality pass, "Keyboard through a running command"), as Add
// bots' name and the draft screen's fields already do. Add bots' Describe what you need, Suggested bots' "Not quite
// right?" and Settings' Home name, each while its request runs. The routes are stand-ins that never answer.
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: async () => ({ templates: [] }), template: () => new Promise(() => {}) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({ templates: [] }) } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => ({ ...(await original()), useHomes: () => ({ rename: () => new Promise(() => {}) }) }));
const { default: MercbotDescribeBox } = await import("../../src/components/mercbot/MercbotDescribeBox.vue");
const { default: MercbotPlanReview } = await import("../../src/components/mercbot/MercbotPlanReview.vue");
const { default: MercbotHomeName } = await import("../../src/components/mercbot/MercbotHomeName.vue");

/** The field `pattern` finds: whether it's disabled, and whether it's read-only. */
const fieldState = (html, pattern) => elements(html, pattern).map((field) => ["disabled" in field, "readonly" in field]);

/** A plan being changed: Suggested bots' planner (useBotPlan.js) while Mercbot answers "Not quite right?". */
const asking = () => ({
  describe: ref("a cook"), plan: ref({ summary: "" }), bots: ref([]), drafts: ref({}), unticked: ref(new Set()), adding: ref([]), addable: ref([]),
  writing: ref(false), ready: ref(false), batch: ref({}), asking: ref(true), failure: ref(""),
  suggest: () => {}, write: () => {}, tick: () => {}, useDraft: () => {}
});

describe("a field whose request is running", () => {
  it("keeps Describe what you need's box, read-only, while Mercbot suggests bots", async () => {
    const { html } = await rendered(MercbotDescribeBox, { busy: true, modelValue: "I run a dog-grooming salon" });
    expect(fieldState(html, /id="mb-describe-words"/u)).toEqual([[false, true]]);
  });

  it("keeps Not quite right?'s field, read-only, while Mercbot changes the plan", async () => {
    const { html } = await rendered(MercbotPlanReview, { planner: asking() });
    expect(fieldState(html, /id="mb-plan-change"/u)).toEqual([[false, true]]);
  });

  it("keeps Home name's field, read-only, while the new name is saved", async () => {
    const { html } = await rendered(MercbotHomeName, { home: { name: "Rossi", slug: "rossi" }, manages: true }, (setup) => {
      setup.draft = "Rossi family";
      setup.save();
    });
    expect(fieldState(html, /aria-label="Home name"/u)).toEqual([[false, true]]);
  });
});
