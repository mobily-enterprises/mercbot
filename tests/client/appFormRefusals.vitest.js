import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// An app's form (AppForm.vue) says under a field what's wrong with what's in it, as the server would refuse it: an email
// that isn't one, a number that isn't one, and the field's own min, max and pattern (D-140) after its label. A form
// adding a record says nothing of a field until the person has typed in it. The screen's runtime is a stand-in.
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {}, errorText: (error, fallback) => error?.message || fallback }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordFileField.vue", () => ({ default: { render: () => null } }));
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");

const PEOPLE = {
  id: "t1",
  key: "people",
  label: "People",
  fields: [
    { key: "email", label: "Email", type: "email", options: {} },
    { key: "visits", label: "Visits", type: "number", options: {} },
    { key: "age", label: "Age", type: "number", options: { min: 18, max: 120 } },
    { key: "code", label: "Code", type: "text", options: { pattern: "^[A-Z]{3}$", patternMessage: "three capital letters" } }
  ]
};
const FIELDS = ["email", "visits", "age", "code"];
const runtime = { data: { person: { id: "4" } }, attention: {}, loading: new Set(), people: [], forms: new Map(), referenced: () => "person", queryTable: () => PEOPLE, tableNamed: () => PEOPLE, evaluate: () => undefined };

/** The form with `typed` in its fields, and the words under each field, by label. */
async function form(node, typed) {
  const page = await renderedWithPresses(AppForm, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime }, drive: (setup) => {
    Object.assign(setup.draft, typed);
  } });
  const under = Object.fromEntries(page.drawn.filter((each) => each.name === "VTextField").map((field) => [field.props.label, field.props.errorMessages]));
  return { ...page, under };
}
const editing = (typed) => form({ type: "form", record: "=data.person", fields: FIELDS }, typed);
const adding = (typed) => form({ type: "form", table: "people", fields: FIELDS }, typed);

describe("an app's form showing a record", () => {
  it("says an email that isn't one isn't valid", async () => {
    expect((await editing({ email: "pat@" })).under.Email).toBe("Enter a valid email");
  });

  it("says a number that isn't one isn't a number", async () => {
    expect((await editing({ visits: "x" })).under.Visits).toBe("Enter a number");
  });

  it("says a number under its least, after its label", async () => {
    expect((await editing({ age: "12" })).under.Age).toBe("Age must be at least 18.");
  });

  it("says a number over its most, after its label", async () => {
    expect((await editing({ age: "130" })).under.Age).toBe("Age must be at most 120.");
  });

  it("says words not in the field's pattern, in the field's own words", async () => {
    expect((await editing({ code: "ab" })).under.Code).toBe("Code should be three capital letters.");
  });

  it("says nothing of what's right", async () => {
    expect((await editing({ email: "pat@example.com", visits: "3", age: "40", code: "ABC" })).under).toEqual({ Email: "", Visits: "", Age: "", Code: "" });
  });
});

describe("an app's form adding a record", () => {
  const WRONG = { email: "pat@", visits: "x", age: "12", code: "ab" };

  it("says nothing of a field the person hasn't typed in", async () => {
    expect((await adding(WRONG)).under).toEqual({ Email: "", Visits: "", Age: "", Code: "" });
  });

  it("says what's wrong with a field once the person has typed in it, and only that field", async () => {
    const { drawn, setup } = await adding(WRONG);
    pressOf(drawn, "VTextField", "Email", "onUpdate:modelValue")("pat@");
    expect(Object.fromEntries(setup.entries.map((entry) => [entry.def.label, setup.shownProblem(entry)]))).toEqual({ Email: "Enter a valid email", Visits: "", Age: "", Code: "" });
  });
});
