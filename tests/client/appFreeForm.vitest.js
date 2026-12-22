import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A form of its own fields (D-334) in an app's screen (AppForm.vue): its fields drawn as a table's fields of their types
// are, from the entries' own keys, types and labels; what is typed handed to its button's steps as the form's values, and
// kept after the press, as it saves no record. The screen's runtime is a stand-in that names no table.
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {}, errorText: (error, fallback) => error?.message || fallback }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordFileField.vue", () => ({ default: { render: () => null } }));
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");

const node = {
  type: "form",
  fields: [
    { key: "from", type: "date", label: "From", required: true },
    { key: "kind", type: "choice", label: "Kind", choices: ["All", "Food"], required: true },
    { key: "note", type: "text", label: "Note" }
  ],
  buttons: [{ type: "button", label: "Make the report", do: [{ runScript: { script: "report", input: { from: "=form.from" } } }] }]
};

/** The form drawn with a runtime stand-in recording each press's values. */
async function draw() {
  const runs = [];
  const runtime = {
    data: {},
    loading: new Set(),
    people: [],
    forms: new Map(),
    referenced: () => null,
    queryTable: () => null,
    tableNamed: () => null,
    evaluate: (setting) => setting,
    run: async (steps, options) => (runs.push({ steps, values: options.formValues }), { effects: [] })
  };
  return { runs, ...(await renderedWithPresses(AppForm, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } })) };
}
const labels = (drawn, name) => drawn.filter((each) => each.name === name).map((each) => each.props.label);

describe("a form of its own fields", () => {
  it("draws its fields by their own labels and types", async () => {
    const { drawn } = await draw();
    expect([labels(drawn, "VTextField"), labels(drawn, "VRadioGroup")]).toEqual([["From *", "Note"], ["Kind *"]]);
  });

  it("hands what is typed to its button's steps and keeps it", async () => {
    const { setup, runs } = await draw();
    Object.assign(setup.draft, { from: "2026-03-01", kind: "Food", note: "" });
    await setup.submit("content/0/buttons/0/do");
    expect(runs).toEqual([{ steps: "content/0/buttons/0/do", values: { from: "2026-03-01", kind: "Food", note: null } }]);
    expect(setup.draft.from).toBe("2026-03-01");
  });

  it("runs nothing while a required field is empty", async () => {
    const { setup, runs } = await draw();
    Object.assign(setup.draft, { from: "", kind: "Food" });
    await setup.submit("content/0/buttons/0/do");
    expect(runs).toEqual([]);
  });
});

// A choice picked in its radio group is the one the form holds.
describe("a required choice of a form of its own fields", () => {
  it("keeps the choice picked", async () => {
    const { drawn, setup } = await draw();
    pressOf(drawn, "VRadioGroup", "Kind *", "onUpdate:modelValue")("All");
    expect(setup.draft.kind).toBe("All");
  });
});
