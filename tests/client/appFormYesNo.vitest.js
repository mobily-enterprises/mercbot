import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A yes/no field in an app's form (AppForm.vue) is Material 3's checkbox, the box then its label: the form saves its
// value later, with the form's button, where a switch would say it took effect at once. Unticked is an answer (no), so it
// is never missing: a required one shows no mark and doesn't make the form say "* indicates required". The screen's
// runtime is a stand-in.
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {}, errorText: (error, fallback) => error?.message || fallback }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordFileField.vue", () => ({ default: { render: () => null } }));
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");

const chores = { id: "t1", key: "chores", label: "Chores", fields: [{ key: "framed", label: "Done", type: "yesno", options: {} }] };
const runtime = { data: {}, loading: new Set(), people: [], forms: new Map(), referenced: () => null, queryTable: () => chores, tableNamed: () => chores, evaluate: (setting) => setting };

async function draw(field) {
  const node = { type: "form", table: "chores", fields: [field] };
  return renderedWithPresses(AppForm, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } });
}
const drawn = async (field) => (await draw(field)).drawn;
const controls = (all) => all.filter((each) => ["VCheckbox", "VSwitch"].includes(each.name)).map((each) => [each.name, each.props.label]);

describe("a yes/no field in a form", () => {
  it("is a checkbox with its label beside it, never a switch", async () => {
    expect(controls(await drawn("framed"))).toEqual([["VCheckbox", "Done"]]);
  });

  it("shows no mark when it is required: unticked is an answer", async () => {
    expect(controls(await drawn({ field: "framed", required: true }))).toEqual([["VCheckbox", "Done"]]);
  });

  it("doesn't make the form say what the mark means when it is required", async () => {
    expect((await draw({ field: "framed", required: true })).html).not.toContain("indicates required");
  });
});
